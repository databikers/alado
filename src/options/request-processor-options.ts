import { Router } from '@router';
import { OpenApiDoc } from './open-api-doc';
import { AladoServerLogger, CompiledHooks, RateLimit } from '@dto';
import { ParsingOptions } from './parsing-options';
import { Compression } from './compression-options';

export type RequestProcessorOptions = {
  router: Router;
  openApiDoc: OpenApiDoc;
  enableCors?: boolean;
  headers?: Record<string, string>;
  logger?: AladoServerLogger;
  verbose?: boolean;
  maxBodySizeBytes?: number;
  trustProxy?: boolean | number;
  parsing?: ParsingOptions;
  handlerTimeoutMs?: number;
  bodyIdleTimeoutMs?: number;
  validationErrors?: 'first' | 'all';
  compression?: Compression;
  // shared with the server: `stopping` is true from stop() until the next start()
  lifecycle?: ServerLifecycle;
  // the server's hooks, checked and as lists; undefined without hooks
  hooks?: CompiledHooks;
  // the server's limit, checked; undefined without one
  rateLimit?: RateLimit;
};

export type ServerLifecycle = { stopping: boolean };
