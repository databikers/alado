import { Server } from 'http';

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
  DEFAULT_ID,
} from '@const';
import { AladoServerOptions, ServerLifecycle } from '@options';
import { AladoServerLogger, Context, Response } from '@dto';
import { Router } from '@router';
import { httpServerFactory } from '@factory';
import { clearRoutePath, compileHooks, compileRateLimit, resolveSecurityHeaders, validateAladoOptions } from '@helper';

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

  constructor(options: AladoServerOptions) {
    if (!options.cors) {
      options.cors = { enable: false };
    }
    if (!options.openApiDoc) {
      options.openApiDoc = { enable: false };
    }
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
      },
      this.openApiDocObject,
    );
    this.port = options.port;
    this.host = options.host || defaultHost;
    this.backlog = options.backlog || defaultBacklog;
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
    return this.server.listen(this.port, this.host, this.backlog);
  }

  /**
   * Stops listening. `cb` is always called: with the error from close(), or at once when not
   * listening. Requests that are running are answered first; their responses carry
   * `Connection: close`, so no connection is kept alive past its last response and stop() does not
   * wait for keepAliveTimeout.
   */
  public stop(cb?: (error?: Error) => void): Server {
    if (this.listening) {
      this.lifecycle.stopping = true;
      return this.server.close(cb);
    }
    if (cb) {
      queueMicrotask(() => cb());
    }
    return this.server;
  }
}
