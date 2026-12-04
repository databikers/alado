import { ContextOptions } from '@options';
import { ContextAuth } from './request-authentication';
import { Response } from './response';
import { ContextRequest } from './request';
import { ContextAccessControl } from './access-control-config';
import { RouteHooks } from './hooks';

export type Context<T> = {
  title: string;
  auth?: ContextAuth;
  accessControl?: ContextAccessControl;
  // run for this route only, after the server's hooks of the same kind
  hooks?: RouteHooks;
  options: ContextOptions;
  request: ContextRequest;
  response: Response<Record<keyof T, any>>;
};
