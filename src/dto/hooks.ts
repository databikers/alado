import { HttpMethod } from '@const';
import { Request } from './request';
import { Response } from './response';

/** The route that answers a request: its method and its path as registered ("/users/:id"). */
export type RouteInfo = {
  method: HttpMethod;
  path: string;
};

/** What onFinished is told about a request once nothing more is written for it. */
export type FinishedInfo = {
  // the status that was sent; 0 when the connection ended before a status line went out
  statusCode: number;
  // from the moment the request reached alado to the end of the response, in milliseconds
  durationMs: number;
  // true when the response was not written to its end (the client left, the connection was dropped)
  aborted: boolean;
};

type HookAnswer = void | null | undefined | Response<any>;

/**
 * Before routing: only `request`, `ip`, `origin`, `method`, `url`, `headers` and `state` are set.
 * Returning a response answers the request with it; returning nothing lets it continue.
 */
export type OnRequestHook = (request: Request) => HookAnswer | Promise<HookAnswer>;

/**
 * After authentication, access control and validation, right before the handler, with the request
 * the handler would get. Returning a response answers with it and the handler is not called.
 */
export type BeforeHandlerHook = (request: Request) => HookAnswer | Promise<HookAnswer>;

/**
 * Before a response is written: the handler's, a hook's, or an error (404, 405, a refused or
 * invalid request, an exception). `response` is a copy whose `statusCode`, `headers` and `body` may
 * be changed; returning another response replaces it.
 */
export type BeforeSendHook = (request: Request, response: Response<any>) => HookAnswer | Promise<HookAnswer>;

/**
 * After the response was written to its end or the connection ended. It only observes: it is not
 * awaited, what it returns is ignored, and when it fails the error goes to the logger.
 */
export type OnFinishedHook = (request: Request, info: FinishedInfo) => void | Promise<unknown>;

/** `serverOptions.hooks`: each of them one function or a list, run in order. */
export type Hooks = {
  onRequest?: OnRequestHook | OnRequestHook[];
  beforeHandler?: BeforeHandlerHook | BeforeHandlerHook[];
  beforeSend?: BeforeSendHook | BeforeSendHook[];
  onFinished?: OnFinishedHook | OnFinishedHook[];
};

/**
 * The hooks of one route (`Context.hooks`, `@hooks`), run after the server's of the same kind.
 * There is no onRequest: it runs before a route is known.
 */
export type RouteHooks = Omit<Hooks, 'onRequest'>;

/** Hooks as lists, checked once; a kind without hooks is left out. */
export type CompiledHooks = {
  onRequest?: OnRequestHook[];
  beforeHandler?: BeforeHandlerHook[];
  beforeSend?: BeforeSendHook[];
  onFinished?: OnFinishedHook[];
};
