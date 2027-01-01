import { IncomingHttpHeaders, IncomingMessage } from 'http';
import { Readable } from 'stream';
import { FilePropertyDefinition, PropertyDefinition } from './property-definition';
import { HttpMethod } from '@const';
import { RouteInfo } from './hooks';

export interface ContextRequest {
  headers?: Record<string, PropertyDefinition>;
  query?: Record<string, PropertyDefinition>;
  path?: Record<string, PropertyDefinition>;
  // the fields of the body, or String / Buffer: the handler gets the whole body as a string or as bytes
  body?: Record<string, PropertyDefinition> | StringConstructor | BufferConstructor;
  files?: Record<string, FilePropertyDefinition>;
  // what the auth handlers wrote to request.auth, checked after authentication
  auth?: Record<string, any>;
}

/** A file of a multipart request. */
export interface UploadedFile {
  stream: Readable;
  // byte length of the content
  size: number;
  // the part's Content-Type; application/octet-stream when the client sent none
  mimetype: string;
  // the last segment of the name the client sent (filename="..."), otherwise unchecked: never use it
  // as a path as is
  filename: string;
}

export interface Request {
  request: IncomingMessage;
  ip?: string;
  origin?: string;
  method?: HttpMethod;
  url?: string;
  auth?: Record<string, any>;
  // text as it was sent, or what the validator (number(), bigint()) and the transform of a field made of it
  path?: Record<string, any>;
  headers?: IncomingHttpHeaders;
  query?: Record<string, any>;
  body?: Record<string, any>;
  rawBody?: string;
  // the exact bytes of a body with a binary Content-Type (application/octet-stream, image/*, ...)
  rawBodyBytes?: Buffer;
  // with parsing.repeatedFiles: 'array', a field sent several times (or as name[]) holds an UploadedFile[]
  files?: Record<string, UploadedFile>;
  // aborted when the client closes the connection before it has its answer, and when handlerTimeoutMs is
  // over: give it to fetch() and to database drivers. Every request alado gives you has it; a copy made
  // with { ...request } does not
  signal?: AbortSignal;
  // the route that answers the request, as registered ("/users/:id"); unset where no route matched
  route?: RouteInfo;
  // empty for every request and never read by alado: what a hook leaves here (a request id, a start
  // time, a tenant) is there for the hooks after it and for the handler
  state: Record<string, any>;
}
