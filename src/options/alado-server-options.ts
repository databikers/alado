import { ServerOptions } from 'http';
import { AladoServerLogger, Hooks } from '@dto';
import { OpenApiDoc } from './open-api-doc';
import { CorsOptions } from './cors-options';
import { ParsingOptions } from './parsing-options';
import { SecureContextOptions } from 'tls';

export type AladoServerOptions = {
  port: number;
  cors?: CorsOptions;
  openApiDoc?: OpenApiDoc;
  headers?: Record<string, string>;
  serverOptions?: ServerOptions;
  host?: string;
  backlog?: number;
  ssl?: SecureContextOptions;
  logger?: AladoServerLogger;
  verbose?: boolean;
  appId?: string;
  maxBodySizeBytes?: number;
  trustProxy?: boolean | number;
  caseSensitiveRoutes?: boolean;
  parsing?: ParsingOptions;
  // how long a handler may take to answer, in milliseconds (default 60 000, a slower one gets 503);
  // 0 for no limit
  handlerTimeoutMs?: number;
  // how long reading a request body may wait for its next part, in milliseconds (default 30 000, then
  // 408 and the connection is closed); 0 for no limit
  bodyIdleTimeoutMs?: number;
  // security headers on every response: true for the preset (HSTS, Referrer-Policy, X-Frame-Options,
  // CSP frame-ancestors), or an object that changes it (false leaves a header out); default none
  securityHeaders?: SecurityHeadersOption;
  // functions run for every request at fixed points: onRequest (before routing), beforeHandler,
  // beforeSend and onFinished; a route adds its own with Context.hooks or @hooks
  hooks?: Hooks;
};

export type SecurityHeadersOption = boolean | Record<string, string | false>;
