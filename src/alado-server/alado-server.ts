import { Server } from 'http';
import { Server as HttpsServer } from 'https';
import { Socket } from 'net';

import {
  HttpMethod,
  defaultOpenApiDocObject,
  defaultHost,
  defaultBacklog,
  defaultCorsAllowedHeaders,
  defaultMaxBodySizeBytes,
  defaultMaxMultipartParts,
  defaultHandlerTimeoutMs,
  defaultBodyIdleTimeoutMs,
  defaultStopTimeoutMs,
  maxTimerMs,
  DEFAULT_ID,
} from '@const';
import { AladoServerOptions, CorsOptions, OpenApiDoc, ServerLifecycle } from '@options';
import { AladoServerLogger, Context, Response } from '@dto';
import { Router } from '@router';
import { httpServerFactory } from '@factory';
import {
  clearRoutePath,
  compileCompression,
  compileHooks,
  compileRateLimit,
  resolveSecurityHeaders,
  safeLog,
  validateAladoOptions,
} from '@helper';

/**
 * The headers added to every response: `securityHeaders` (if any) with `headers` over them, names
 * compared in any letter case. Without securityHeaders this is `headers` unchanged.
 */
function withSecurityHeaders(options: AladoServerOptions): Record<string, string> | undefined {
  const security: Record<string, string> = resolveSecurityHeaders(options.securityHeaders);
  const names: Set<string> = new Set(Object.keys(options.headers || {}).map((name) => name.toLowerCase()));
  const kept: [
    string,
    string,
  ][] = Object.entries(security).filter(([name]) => !names.has(name.toLowerCase()));
  return kept.length ? { ...Object.fromEntries(kept), ...options.headers } : options.headers;
}

export class AladoServer {
  private readonly appId: string;
  private readonly router: Router;
  private readonly server: Server;
  private readonly openApiDocObject: any;
  private port: number;
  private host: string;
  private backlog: number;
  private readonly logger?: AladoServerLogger;
  private readonly lifecycle: ServerLifecycle = { stopping: false };
  // listen() was called and the server is not listening yet (the address is being looked up or bound)
  private starting: boolean = false;
  // stop() was called and the server has not closed yet: requests that were running are being answered
  private closing: boolean = false;
  private readonly stopTimeoutMs: number;
  // open connections, for stop(): Node waits for one that has not sent a request
  private readonly connections: Set<Socket> = new Set();

  constructor(serverOptions: AladoServerOptions) {
    // the defaults and the normalised docs route go to a copy: the caller's object was changed in
    // place (cors and openApiDoc added, openApiDoc.route rewritten), which showed up wherever the same
    // object was used again, e.g. to compare it or to create another server
    const options: AladoServerOptions & { cors: CorsOptions; openApiDoc: OpenApiDoc } = {
      ...serverOptions,
      cors: serverOptions.cors || { enable: false },
      openApiDoc: serverOptions.openApiDoc ? { ...serverOptions.openApiDoc } : { enable: false },
    };
    validateAladoOptions(options);
    this.appId = options.appId || DEFAULT_ID;
    if (options.openApiDoc?.route) {
      options.openApiDoc.route = `${clearRoutePath(options.openApiDoc.route)}`;
    }
    this.logger = options.logger || (console as AladoServerLogger);
    // checked here: a limit that cannot work fails at startup, not on the first request
    const rateLimit = compileRateLimit(options.rateLimit, 'AladoServerOptions.rateLimit') || undefined;
    // a deep copy: a shallow one would share `paths` and `components` with every other instance in
    // the process, so one server's swagger.json would list the routes of all of them
    this.openApiDocObject = { ...structuredClone(defaultOpenApiDocObject), info: options.openApiDoc?.info || {} };
    if (options.validationErrors === 'all') {
      this.openApiDocObject.components.schemas.Error.properties.errors = {
        type: 'array',
        description: 'Every refused field, when the request is not valid',
        items: {
          type: 'object',
          properties: { field: { type: 'string', example: 'body.email' }, message: { type: 'string' } },
          required: [
            'field',
            'message',
          ],
        },
      };
    }
    this.router = new Router(
      {
        cors: {
          enable: options.cors?.enable,
          allowedOrigin: options?.cors?.allowedOrigin || '*',
          // ?? and not ||: an explicit [] allows no request headers
          allowedHeaders: options?.cors?.allowedHeaders ?? [...defaultCorsAllowedHeaders],
          allowedMethods: new Map<any, any>(),
          exposeHeaders: options?.cors?.exposeHeaders || [],
          allowedCredentials: options?.cors?.allowedCredentials || false,
          maxAge: options?.cors?.maxAge,
        },
        openApiDoc: options.openApiDoc,
        logger: this.logger,
        caseSensitiveRoutes: options.caseSensitiveRoutes ?? true,
        rateLimited: rateLimit !== undefined,
        parsing: options.parsing,
      },
      this.openApiDocObject,
    );
    this.port = options.port;
    this.host = options.host || defaultHost;
    this.backlog = options.backlog || defaultBacklog;
    // a handler keeps the time its own limit gives it; 0 explicitly disables this one
    this.stopTimeoutMs =
      options.stopTimeoutMs ??
      Math.min(maxTimerMs, Math.max(defaultStopTimeoutMs, options.handlerTimeoutMs ?? defaultHandlerTimeoutMs));
    this.server = httpServerFactory(
      {
        router: this.router,
        // the security headers first: a header of the same name in `headers` replaces one of them
        headers: withSecurityHeaders(options),
        openApiDoc: options.openApiDoc,
        enableCors: options.cors?.enable,
        logger: this.logger,
        verbose: options.verbose,
        // 0 explicitly disables the limit
        maxBodySizeBytes: options.maxBodySizeBytes ?? defaultMaxBodySizeBytes,
        trustProxy: options.trustProxy ?? false,
        // 0 explicitly disables the limit
        handlerTimeoutMs: options.handlerTimeoutMs ?? defaultHandlerTimeoutMs,
        // 0 explicitly disables the limit
        bodyIdleTimeoutMs: options.bodyIdleTimeoutMs ?? defaultBodyIdleTimeoutMs,
        validationErrors: options.validationErrors,
        // checked here: an option that cannot work fails at startup, not on the first request
        compression: compileCompression(options.compression),
        parsing: {
          repeatedFiles: options.parsing?.repeatedFiles ?? 'last',
          maxFilesPerField: options.parsing?.maxFilesPerField ?? 1,
          maxParts: options.parsing?.maxParts ?? defaultMaxMultipartParts,
        },
        lifecycle: this.lifecycle,
        // checked here: a hook that is not a function fails at startup, not on the first request
        hooks: compileHooks(options.hooks, 'AladoServerOptions.hooks'),
        rateLimit,
      },
      options.serverOptions,
      options.ssl,
    );
    this.trackConnections();
  }

  private trackConnections(): void {
    const { connections } = this;
    // one listener for every socket, which is its `this`: with a closure per connection, closed sockets
    // stayed in memory long enough to make every garbage collection after them several times longer
    const forget = function (this: Socket): void {
      connections.delete(this);
    };
    const track = (socket: Socket): void => {
      connections.add(socket);
      socket.on('close', forget);
    };
    this.server.on('connection', track);
    if (this.server instanceof HttpsServer) {
      // requests come over the TLS socket: the TCP one below it only counts until the handshake is done
      this.server.on('secureConnection', (secure: Socket & { _parent?: Socket }) => {
        if (secure._parent) {
          this.connections.delete(secure._parent);
        }
        track(secure);
      });
    }
  }

  /**
   * Ends the connections without a request: opened ahead by a browser or a health check, or stopped in
   * the middle of the request headers. server.close() ends only connections that are idle after a
   * response, and it also stops the timer that would time out the others, so one silent connection kept
   * stop() from ever finishing. A connection whose request is being answered (Node keeps its response in
   * _httpMessage) is left alone: it closes after the answer.
   */
  private endSilentConnections(): void {
    for (const socket of this.connections) {
      if (!(socket as Socket & { _httpMessage?: unknown })._httpMessage) {
        socket.destroy();
      }
    }
  }

  /**
   * stopTimeoutMs is over: closes the connections that are left. An event stream, a download nobody reads
   * or a handler without a limit has no end of its own, and stop() waited for it until the process
   * manager killed the process, before its callback could close a database or flush a log.
   */
  private endRunningConnections(): void {
    safeLog(
      this.logger as AladoServerLogger,
      'log',
      `alado: stop() waited ${this.stopTimeoutMs} ms, ${this.connections.size} connection(s) still in use are closed`,
    );
    for (const socket of this.connections) {
      socket.destroy();
    }
  }

  public get listening(): boolean {
    return this.server.listening;
  }

  public get(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.GET, path, context, handler);
  }

  public query(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.QUERY, path, context, handler);
  }

  public post(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.POST, path, context, handler);
  }

  public put(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.PUT, path, context, handler);
  }

  public patch(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.PATCH, path, context, handler);
  }

  public delete(
    path: string,
    context: Context<any>,
    handler: (request: any) => Response<any> | Promise<Response<any>>,
  ) {
    this.router.use(HttpMethod.DELETE, path, context, handler);
  }

  public head(path: string, context: Context<any>, handler: (request: any) => Response<any> | Promise<Response<any>>) {
    this.router.use(HttpMethod.HEAD, path, context, handler);
  }

  /**
   * Starts listening. `cb` is called once: without an argument when the server listens (also when
   * it already did), with the error when it cannot (EADDRINUSE, EACCES, ...). Without `cb`, such
   * an error is emitted by the returned server, as Node does.
   */
  public start(cb?: (err?: Error) => void): Server {
    if (this.listening) {
      if (cb) {
        queueMicrotask(() => cb());
      }
      return this.server;
    }
    if (cb) {
      const onError = (error: Error): void => {
        this.starting = false;
        this.server.removeListener('listening', onListening);
        cb(error);
      };
      const onListening = (): void => {
        this.server.removeListener('error', onError);
        cb();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
    }
    this.lifecycle.stopping = false;
    this.starting = true;
    this.server.once('listening', () => {
      this.starting = false;
    });
    return this.server.listen(this.port, this.host, this.backlog);
  }

  /**
   * Stops listening. `cb` is always called: with the error from close(), or at once when not
   * listening. Requests that are running are answered first; their responses carry
   * `Connection: close`, so no connection is kept alive past its last response and stop() does not
   * wait for keepAliveTimeout. What is still running after stopTimeoutMs is cut off.
   */
  public stop(cb?: (error?: Error) => void): Server {
    if (this.starting && !this.listening) {
      // start() is still binding: stopped now, the server would start listening right after and keep
      // the port, while `cb` said it had stopped. Stopped once it listens (or once binding fails)
      const onListening = (): void => {
        this.server.removeListener('error', onError);
        this.stop(cb);
      };
      const onError = (): void => {
        this.server.removeListener('listening', onListening);
        this.starting = false;
        cb?.();
      };
      this.server.once('listening', onListening);
      this.server.once('error', onError);
      return this.server;
    }
    if (this.closing) {
      // the server stops listening at once but closes only when the requests that were running are
      // answered: a second stop() is called back then too, not while they still run
      this.server.once('close', () => cb?.());
      return this.server;
    }
    if (this.listening) {
      this.lifecycle.stopping = true;
      this.closing = true;
      const deadline: NodeJS.Timeout | undefined = this.stopTimeoutMs
        ? setTimeout(() => this.endRunningConnections(), this.stopTimeoutMs)
        : undefined;
      this.server.once('close', () => {
        clearTimeout(deadline);
        this.closing = false;
      });
      this.server.close(cb);
      this.endSilentConnections();
      return this.server;
    }
    if (cb) {
      queueMicrotask(() => cb());
    }
    return this.server;
  }
}
