import { ContextOptions } from '@options';
import { ContextAuth } from './request-authentication';
import { Response } from './response';
import { ContextRequest } from './request';
import { ContextAccessControl } from './access-control-config';

export type Context<T> = {
  title: string;
  auth?: ContextAuth;
  accessControl?: ContextAccessControl;
  options: ContextOptions;
  request: ContextRequest;
  response: Response<Record<keyof T, any>>;
};
