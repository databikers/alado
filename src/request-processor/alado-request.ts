import { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'http';
import { HttpMethod } from '@const';
import { Request, RouteInfo, UploadedFile } from '@dto';

type Known = {
  ip: string;
  origin: string;
  method: HttpMethod;
  url: string;
  path: Record<string, any>;
  query: Record<string, any>;
  route?: RouteInfo;
};

/**
 * The request a handler gets. A class for the sake of `signal`: most handlers never read it, and an
 * AbortController for every request costs more than the rest of this object. The getter is on the
 * prototype, so it costs a request nothing until it is read.
 */
export class AladoRequest implements Request {
  declare public request: IncomingMessage;
  declare public ip: string;
  declare public origin: string;
  declare public method: HttpMethod;
  declare public url: string;
  declare public auth: Record<string, any>;
  declare public headers: IncomingHttpHeaders;
  declare public path: Record<string, any>;
  declare public query: Record<string, any>;
  declare public body?: Record<string, any>;
  declare public rawBody?: string;
  declare public rawBodyBytes?: Buffer;
  declare public files: Record<string, UploadedFile>;
  declare public route?: RouteInfo;
  declare public state: Record<string, any>;
  readonly #response: ServerResponse;
  #controller?: AbortController;
  // why it was aborted, also when nobody had read `signal` by then
  #reason?: Error;

  constructor(request: IncomingMessage, response: ServerResponse, known: Known) {
    this.request = request;
    this.ip = known.ip;
    this.origin = known.origin;
    this.method = known.method;
    this.url = known.url;
    this.auth = {};
    this.headers = request.headers;
    this.path = known.path;
    this.query = known.query;
    this.body = {};
    this.files = {};
    if (known.route !== undefined) {
      this.route = known.route;
    }
    this.state = {};
    this.#response = response;
  }

  public get signal(): AbortSignal {
    if (this.#controller === undefined) {
      this.#controller = new AbortController();
      const response: ServerResponse = this.#response;
      const left = (): void => {
        // 'close' comes after every response; one that was written to its end has nothing to cancel
        if (!response.writableFinished) {
          AladoRequest.abort(this, new DOMException('The client closed the connection', 'AbortError'));
        }
      };
      if (this.#reason !== undefined) {
        this.#controller.abort(this.#reason);
      } else if (response.destroyed) {
        left();
      } else {
        response.once('close', left);
      }
    }
    return this.#controller.signal;
  }

  /** Ends what the handler started with `request.signal`. The first reason stays. */
  public static abort(request: AladoRequest, reason: Error): void {
    if (request.#reason === undefined) {
      request.#reason = reason;
      request.#controller?.abort(reason);
    }
  }

  /**
   * Whether `error` is the end of work that `request.signal` cancelled, not a failure: the reason itself
   * (fetch), or an AbortError (Node's own functions, most clients).
   */
  public static isCancellation(request: AladoRequest, error: any): boolean {
    const reason: Error | undefined = request.#reason;
    return reason !== undefined && (error === reason || error?.cause === reason || error?.name === 'AbortError');
  }
}
