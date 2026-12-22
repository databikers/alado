import { AladoServerLogger } from '@dto';
import { OpenApiDoc } from './open-api-doc';
import { ParsingOptions } from './parsing-options';
import { RouterCorsOptions } from './cors-options';

export type RouterOptions = {
  cors: RouterCorsOptions;
  openApiDoc?: OpenApiDoc;
  logger?: AladoServerLogger;
  caseSensitiveRoutes?: boolean;
  // the server has a rate limit: routes under it document the 429 they may answer
  rateLimited?: boolean;
  // how the server gives files: documented for the routes that take them
  parsing?: ParsingOptions;
};
