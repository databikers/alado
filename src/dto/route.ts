import { RegisteredContext } from './context';
import { Request } from './request';
import { Response } from './response';
import { CompiledHooks, RouteInfo } from './hooks';

export type Route<T> = {
  route: RegExp;
  path: Record<string, string>;
  context: RegisteredContext<T>;
  handler: (request: Request) => any;
  allowedMethods?: string[];
  // a path parameter with a malformed percent-encoding: the request is refused with 400
  malformedPath?: boolean;
  optionsDataKey?: string;
  // one object per registered route, given to every request it answers as request.route
  info?: RouteInfo;
  // Context.hooks, checked and as lists; undefined for a route without hooks
  hooks?: CompiledHooks;
  // Context.rateLimit: the route's own counters, false for a route without a limit, undefined for
  // one under the server's limit
  limiter?: RouteLimiter | false;
  // what tells this route from the others in a key of the server's limit (perEndpoint)
  limitKey?: string;
  // keeps undeclared fields out of the answer; set when the response is declared with a DTO class
  responseFilter?: (response: Response<any>) => Response<any>;
};

/** The counters of a route's own limit (a RateLimiter). */
export type RouteLimiter = { hit: (key: string, now?: number) => number };
