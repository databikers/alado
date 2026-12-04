import { Context } from './context';
import { Request } from './request';
import { CompiledHooks, RouteInfo } from './hooks';

export type Route<T> = {
  route: RegExp;
  path: Record<string, string>;
  context: Context<T>;
  handler: (request: Request) => any;
  allowedMethods?: string[];
  optionsDataKey?: string;
  // one object per registered route, given to every request it answers as request.route
  info?: RouteInfo;
  // Context.hooks, checked and as lists; undefined for a route without hooks
  hooks?: CompiledHooks;
};
