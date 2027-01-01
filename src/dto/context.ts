import { ContextOptions } from '@options';
import { ContextAuth } from './request-authentication';
import { Response } from './response';
import { ContextRequest } from './request';
import { PropertyDefinition } from './property-definition';
import { ContextAccessControl } from './access-control-config';
import { RouteHooks } from './hooks';
import { RouteRateLimit } from './rate-limit';

export type Context<T> = {
  title: string;
  auth?: ContextAuth;
  accessControl?: ContextAccessControl;
  // run for this route only, after the server's hooks of the same kind
  hooks?: RouteHooks;
  // the limit of this route in place of the server's, or false for none
  rateLimit?: RouteRateLimit;
  options?: ContextOptions;
  // left out: the route declares no fields
  request?: ContextRequest;
  // for the OpenAPI document, and the fields sent when its body is a DTO class; left out: undocumented
  response?: Response<Record<keyof T, any>>;
};

/**
 * A context once its route is registered: the router fills in the parts of `request` left out and takes
 * `body: String` or `body: Buffer` out of it (see wholeBody()).
 */
export type RegisteredContext<T> = Context<T> & {
  request: ContextRequest & { body?: Record<string, PropertyDefinition> };
};
