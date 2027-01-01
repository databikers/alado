import { ServerOptions } from 'http';
import { AladoServerLogger, Hooks, RateLimit } from '@dto';
import { OpenApiDoc } from './open-api-doc';
import { CorsOptions } from './cors-options';
import { ParsingOptions } from './parsing-options';
import { SecureContextOptions } from 'tls';
import { CompressionOptions } from './compression-options';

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
  // what a request that fails validation is told: 'first' (default), the error of the first refused field,
  // or 'all', which checks every field and adds the list: { message, errors: [{ field, message }] }
  validationErrors?: 'first' | 'all';
  // compresses text, JSON and XML answers (Brotli or gzip) for clients that accept it; off by default:
  // where nginx or a CDN stands in front, let it do this
  compression?: boolean | CompressionOptions;
  // how long stop() waits for the requests and streams that are running, in milliseconds (default
  // 60 000, or handlerTimeoutMs when that is longer), then their connections are closed; 0 for no limit
  stopTimeoutMs?: number;
  // security headers on every response: true for the preset (HSTS, Referrer-Policy, X-Frame-Options,
  // CSP frame-ancestors), or an object that changes it (false leaves a header out); default none
  securityHeaders?: SecurityHeadersOption;
  // functions run for every request at fixed points: onRequest (before routing), beforeHandler,
  // beforeSend and onFinished; a route adds its own with Context.hooks or @hooks
  hooks?: Hooks;
  // at most `requests` requests from one IP address per `windowMs`, for the whole API or with
  // perEndpoint for each endpoint; over it a request gets 429. A route sets its own with
  // Context.rateLimit or @rateLimit. In memory, so every process counts for itself
  rateLimit?: RateLimit;
};

export type SecurityHeadersOption = boolean | Record<string, string | false>;
