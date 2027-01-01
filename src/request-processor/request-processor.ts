import { IncomingMessage, STATUS_CODES, ServerResponse } from 'http';
import { join } from 'path';
import { createReadStream, readFileSync } from 'fs';
import { Readable, Transform, TransformCallback, pipeline } from 'stream';
import { isIP } from 'net';

import { ContentType, HttpMethod, SWAGGER_INITIALIZER_FILE_NAME } from '@const';
import { Compression, ContentCoding, RequestProcessorOptions } from '@options';
import {
  AladoServerError,
  BeforeHandlerHook,
  BeforeSendHook,
  CompiledHooks,
  Context,
  ContextRequest,
  isHttpError,
  OnFinishedHook,
  RegisteredContext,
  Request,
  RequestLogContext,
  Response,
  Route,
} from '@dto';
import {
  accessControlChecker,
  accessControlRules,
  authenticate,
  authStrategies,
  bodyMethods,
  bodyParser,
  bodyReaders,
  wholeBody,
  queryParser,
  clearRoutePath,
  compressBody,
  compressStream,
  isCompressible,
  negotiateCoding,
  corsAllowOrigin,
  corsStaticHeaders,
  corsVariesByOrigin,
  FORM_BODY,
  isReadableStream,
  jsonValue,
  validateRequestFiles,
  validateRequestPart,
  openApi32,
  openApiJsonPath,
  swaggerContentTypes,
  swaggerUiAssetPath,
  swaggerUiFileNames,
  safeLog,
  DeadlineTracker,
  EventStreamBody,
  Deadline,
  RateLimiter,
  RefusedFields,
  rateLimitClient,
} from '@helper';
import { malformedPathError } from '../router/router';
import { AladoRequest } from './alado-request';

/**
 * Maps a request path (already through clearRoutePath, query string removed) to a Swagger UI
 * file name, or undefined if it is not one. Files are only served under the docs route; the docs
 * page sets <base href="<route>/"> so its relative asset URLs resolve there. Only a docs route of
 * "/" serves files from the root. The result is always an exact entry of the swagger-ui-dist
 * listing, so no part of the URL ever reaches the filesystem (no `..`, no subdirectories).
 */
export function resolveSwaggerUiFile(pathname: string, docsRoute: string): string | undefined {
  const route: string = clearRoutePath(docsRoute || '');
  let name: string | undefined;
  if (pathname === route || (!route && pathname === '')) {
    name = 'index.html';
  } else if (pathname.startsWith(`${route}/`)) {
    name = pathname.slice(route.length + 1);
  }
  return name !== undefined && swaggerUiFileNames().has(name) ? name : undefined;
}

function decodedPath(path: string): string {
  if (path.indexOf('%') === -1) {
    return path;
  }
  try {
    // decodeURI leaves "%2F" as it is
    return decodeURI(path);
  } catch {
    return path;
  }
}

const htmlAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The docs page title: "Alado | <openApiDoc.info.title>", or "Alado" when the API has no title. */
export function swaggerPageTitle(apiTitle?: unknown): string {
  const name: string = typeof apiTitle === 'string' ? apiTitle.trim() : '';
  return name ? `Alado | ${name}` : 'Alado';
}

/**
 * Swagger UI's index.html, with a <base> so its relative asset URLs stay under the docs route, and
 * the page title (Swagger UI's own "Swagger UI") replaced by `title`, escaped: it is the API's text.
 */
export function swaggerIndexHtml(html: string, docsRoute: string, title: string = swaggerPageTitle()): string {
  const base: string = `<base href="${htmlAttribute(`${clearRoutePath(docsRoute || '')}/`)}" />`;
  const titleTag: string = `<title>${htmlAttribute(title)}</title>`;
  let withTitle: boolean = false;
  const page: string = html.replace(/<title>[^<]*<\/title>/i, () => {
    withTitle = true;
    return titleTag;
  });
  return page.replace(
    /<head([^>]*)>/i,
    (head: string) => `${head}\n    ${base}${withTitle ? '' : `\n    ${titleTag}`}`,
  );
}

function errorBody({ message, errors }: AladoServerError): object {
  return errors ? { message, errors } : { message };
}

/** The statusCode of a thrown value, read as the one of a returned response is: '404' is 404. */
function statusOf(e: any): number | undefined {
  const statusCode: unknown = e?.statusCode;
  return typeof statusCode === 'number' || typeof statusCode === 'string' ? (statusCode as number) | 0 : undefined;
}

/**
 * Errors thrown for the client keep their status and message: an HttpError, or a plain object such
 * as `{ statusCode: 404, message }` (also what the body parser produces). Anything else is an
 * internal failure: the client gets a generic 500 and the details only go to the logger. That
 * includes every other Error, even one with a `statusCode` of its own: errors from libraries and
 * SDKs carry one too, next to a message that names hosts, buckets or roles.
 */
export function toClientError(e: any): AladoServerError {
  const statusCode: number | undefined = statusOf(e);
  const meantForClient: boolean = isHttpError(e) || (e !== null && typeof e === 'object' && !(e instanceof Error));
  if (meantForClient && statusCode !== undefined && statusCode >= 400 && statusCode < 600) {
    // `throw { statusCode: 404 }` and new HttpError(404) mean that status: without a message of their
    // own they get its reason phrase, not a 500 or an empty message
    const message: string =
      typeof e.message === 'string' && e.message ? e.message : STATUS_CODES[statusCode] || 'Error';
    return { statusCode, message };
  }
  return { statusCode: 500, message: 'Internal Server Error' };
}

/**
 * How an exception from an auth handler is logged. One that carries a 4xx `statusCode`
 * ({ statusCode: 401 }, or an Error with it) is the handler refusing credentials: logged like other
 * client errors, with `verbose` only, so a stream of bad tokens does not flood the log. Anything
 * else (a database down, a bug) is a failure of the handler and is always logged.
 */
export function authHandlerErrorStatus(e: any): number {
  const statusCode: number | undefined = statusOf(e);
  return statusCode !== undefined && statusCode >= 400 && statusCode < 500 ? statusCode : 500;
}

/**
 * A handler that returned no response (a forgotten `return`, a branch without one) or one without a
 * usable statusCode is a bug in the handler. It was answered with 500 and logged as "Cannot
 * destructure property 'statusCode' of 'response'" or "Invalid status code: undefined", which names
 * neither the route nor the mistake; this error names both. The status is read as Node reads it.
 */
export function assertHandlerResponse(response: unknown, route: string, source: string = 'Handler'): void {
  if (response === null || typeof response !== 'object') {
    throw new Error(
      `${source} of ${route} returned ${response === null ? 'null' : typeof response} instead of a response ` +
        `({ statusCode, headers?, body? })`,
    );
  }
  const statusCode: any = (response as Response<any>).statusCode;
  const status: number = statusCode | 0;
  if (status < 100 || status > 999) {
    // a stream body will not be sent: closed here, or its file would stay open
    destroyStreamBody((response as Response<any>).body);
    throw new Error(
      `${source} of ${route} returned a response with statusCode ${
        typeof statusCode === 'string' ? JSON.stringify(statusCode) : String(statusCode)
      }: it should be a number from 100 to 999`,
    );
  }
  if (status < 200) {
    // Node sends a 1xx as an informational response and waits for the final one, which never comes:
    // the client hangs or sees its connection reset
    destroyStreamBody((response as Response<any>).body);
    throw new Error(
      `${source} of ${route} returned a response with statusCode ${status}: an informational status (1xx) ` +
        `cannot be the final answer to a request, use 200 to 599`,
    );
  }
  if (status > 599) {
    // Node writes any three digits, but HTTP statuses end at 599 (RFC 9110 15): clients and proxies
    // treat the rest as an invalid response
    destroyStreamBody((response as Response<any>).body);
    throw new Error(
      `${source} of ${route} returned a response with statusCode ${status}: HTTP statuses go from 200 to 599`,
    );
  }
  const headers: any = (response as Response<any>).headers;
  if (headers !== undefined && headers !== null) {
    // the entries of a Map or a Headers are not properties: a Map lost them all without a word, and a
    // Headers failed on the names of its methods
    if (typeof headers !== 'object' || Array.isArray(headers) || typeof headers.entries === 'function') {
      destroyStreamBody((response as Response<any>).body);
      throw new Error(
        `${source} of ${route} returned headers that are not a plain object { name: value } ` +
          `(convert a Headers or a Map with Object.fromEntries(headers))`,
      );
    }
  }
  const body: unknown = (response as Response<any>).body;
  // JSON.stringify gives {} for these: the client would get an empty object instead of the data
  const unsendable: string | undefined =
    body instanceof Map
      ? 'a Map (convert it, e.g. Object.fromEntries(map))'
      : body instanceof Set
        ? 'a Set (convert it, e.g. [...set])'
        : body instanceof WeakMap || body instanceof WeakSet
          ? 'a WeakMap or WeakSet'
          : isThenable(body)
            ? 'a promise (await it before returning the response)'
            : unsendableObject(body);
  if (unsendable) {
    throw new Error(`${source} of ${route} returned a body that is ${unsendable}: it cannot be sent as JSON`);
  }
}

/**
 * A Content-Length set by the handler has to be the length of the body. Sent as it is, a smaller one
 * leaves the rest of the body on a keep-alive connection, where the client (or a proxy reusing the
 * connection) reads it as the start of the next response; a larger one keeps the client waiting for
 * bytes that never come. A body known here is measured: a mismatch is an error of the handler (500,
 * logged). A stream cannot be measured in advance: it is counted while it is sent (lengthGuard), and
 * one that runs past or stops short of the declared length ends with an error and a closed
 * connection instead of a corrupt one. A HEAD
 * response and a 304 carry the length of a body that is not sent, as RFC 9110 allows.
 */
function checkDeclaredLength(
  res: ServerResponse,
  statusCode: number,
  declared: string,
  isStream: boolean,
  body: unknown,
): void {
  if (res.req?.method === HttpMethod.HEAD || statusCode === 304) {
    return;
  }
  if (isStream) {
    // measured while it is sent (see lengthGuard)
    return;
  }
  const actual: number =
    body === undefined || body === null
      ? 0
      : typeof body === 'string'
        ? Buffer.byteLength(body)
        : (body as Uint8Array).byteLength;
  if (declared !== String(actual)) {
    throw new Error(`The response sets Content-Length ${declared}, but its body has ${actual} bytes`);
  }
}

function binaryBody(body: unknown): unknown {
  if (body instanceof ArrayBuffer || body instanceof SharedArrayBuffer) {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body) && !(body instanceof Uint8Array)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  return body;
}

/** An ETag names exact bytes; the compressed ones are others: W/ says "the same content" (RFC 9110 8.8.1). */
function weakenEtag(headers: HeaderValues): void {
  for (const name of Object.keys(headers)) {
    if (name.length === 4 && name.toLowerCase() === 'etag' && !String(headers[name]).startsWith('W/')) {
      headers[name] = `W/${headers[name]}`;
    }
  }
}

function deleteHeader(headers: HeaderValues, lower: string): void {
  for (const name of Object.keys(headers)) {
    if (name.length === lower.length && name.toLowerCase() === lower) {
      delete headers[name];
    }
  }
}

/** Passes a stream body on and fails when it is longer or shorter than `expected` bytes. */
function lengthGuard(expected: number): Transform {
  let sent: number = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
      sent += chunk.length;
      if (sent > expected) {
        done(new Error(`The response sets Content-Length ${expected}, but its stream body is longer`));
        return;
      }
      done(null, chunk);
    },
    flush(done: TransformCallback): void {
      done(
        sent === expected
          ? null
          : new Error(`The response sets Content-Length ${expected}, but its stream body has ${sent} bytes`),
      );
    },
  });
}

const isBytes = (chunk: unknown): boolean => typeof chunk === 'string' || chunk instanceof Uint8Array;

const notBytes = (chunk: unknown): Error =>
  new Error(
    `The stream body of the response gave ${chunk === null ? 'null' : `a value of type ${typeof chunk}`}, not text or ` +
      `bytes: turn its items into text first, e.g. with JSON.stringify in a Transform`,
  );

/** Passes the chunks of an object-mode stream on and fails at one that is not text or bytes. */
function bytesGuard(): Transform {
  return new Transform({
    writableObjectMode: true,
    transform(chunk: unknown, _encoding: BufferEncoding, done: TransformCallback): void {
      if (isBytes(chunk)) {
        done(null, chunk);
      } else {
        done(notBytes(chunk));
      }
    },
  });
}

/** The answer for a stream body that failed before anything was sent: 404 for a missing file. */
function streamClientError(error: any): AladoServerError {
  return error?.code === 'ENOENT' ? { statusCode: 404, message: 'Not Found' } : toClientError(error);
}

function destroyStreamBody(body: any): void {
  if (body !== null && typeof body === 'object' && typeof body.destroy === 'function' && isReadableStream(body)) {
    // a file stream opens its file on its own: one that is missing (or a source that fails while it is
    // closed) emits an error after this, and an 'error' nobody listens to ends the process
    body.on('error', () => undefined);
    body.destroy();
  }
}

/**
 * The request an error was logged for: method and path, without the query string (it may carry
 * tokens or personal data that do not belong in a log).
 */
export function requestLogContext(req: IncomingMessage): RequestLogContext {
  const target: string = requestTarget(String(req.url ?? ''));
  const end: number = target.search(/[?#]/);
  return { method: String(req.method), path: end === -1 ? target : target.slice(0, end) };
}

/** What a request with hooks carries from its first hook to onFinished. */
type Exchange = {
  request: Request;
  // performance.now() when the request reached handle()
  startedAt: number;
  // the hooks of the route, once one matched
  routeHooks?: CompiledHooks;
};

function hasKeys(value: any): boolean {
  for (const _ in value) {
    return true;
  }
  return false;
}

/** What JSON.stringify would turn into {} among the objects of the platform, with what to send instead. */
function unsendableObject(body: unknown): string | undefined {
  if (body === null || typeof body !== 'object') {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(body);
  // the usual bodies: nothing more to look at
  if (prototype === Object.prototype || prototype === Array.prototype || prototype === null) {
    return undefined;
  }
  if (body instanceof ReadableStream) {
    return 'a web ReadableStream (convert it with Readable.fromWeb(stream) of node:stream)';
  }
  if (body instanceof Blob) {
    return 'a Blob (send Buffer.from(await blob.arrayBuffer()))';
  }
  if (body instanceof URLSearchParams) {
    return 'a URLSearchParams (send its toString())';
  }
  if (body instanceof FormData) {
    return 'a FormData';
  }
  if (body instanceof Error && typeof (body as Error & { toJSON?: unknown }).toJSON !== 'function') {
    return 'an Error (throw it, or send the fields the client should see)';
  }
  if (typeof (body as AsyncIterable<unknown>)[Symbol.asyncIterator] === 'function' && !isReadableStream(body as any)) {
    return 'an async iterator (convert it with Readable.from(iterator) of node:stream)';
  }
  return undefined;
}

function isThenable<T>(value: T | Promise<T>): value is Promise<T> {
  return value !== null && typeof value === 'object' && typeof (value as Promise<T>).then === 'function';
}

const NO_SNIFF_HEADER: string = 'x-content-type-options';

const bodyPathRegExp: RegExp = /^(body|rawBody|files)(\.|\[|$)/;
// where the body has to be read: before authentication or access control when they read it,
// otherwise after both, so a refused request never has its body read and parsed. 'none': the route
// declares nothing that reads it (no body or files fields, no allowUnknownFields), so it is not read
type BodyStage = 'auth' | 'accessControl' | 'validation' | 'none';
const bodyStages: WeakMap<Context<any>, BodyStage> = new WeakMap();

const fileNames: WeakMap<Context<any>, ReadonlySet<string>> = new WeakMap();

// the file fields a route declares, computed once per route
function declaredFileNames(context: RegisteredContext<any>): ReadonlySet<string> {
  let names: ReadonlySet<string> | undefined = fileNames.get(context);
  if (!names) {
    names = new Set(Object.keys(context.request.files || {}));
    fileNames.set(context, names);
  }
  return names;
}

function bodyStage(context: RegisteredContext<any>): BodyStage {
  let stage: BodyStage | undefined = bodyStages.get(context);
  if (stage === undefined) {
    const accessControlPaths: unknown[] = accessControlRules(context.accessControl).flatMap((rule) => [
      rule.inputProperty,
      rule.compareWithProperty,
    ]);
    const reads = (path: unknown): boolean => typeof path === 'string' && bodyPathRegExp.test(path);
    stage = authStrategies(context.auth).some((auth) => reads(auth.inputProperty))
      ? 'auth'
      : accessControlPaths.some(reads)
        ? 'accessControl'
        : context.options?.allowUnknownFields || bodyReaders(context).length
          ? 'validation'
          : 'none';
    bodyStages.set(context, stage);
  }
  return stage;
}

/**
 * Called before the status line goes out. A body that was never read is still on the socket, and
 * Node reads it to the end to keep the connection: harmless for a body within maxBodySizeBytes (a
 * client sending `{}` with every DELETE keeps its connection), but the limit does not apply there.
 * A larger body, a chunked one (its size is unknown) or any body without a limit closes the
 * connection after the response instead, so no more of it is read.
 */
export function settleUnreadBody(req: IncomingMessage, res: ServerResponse, limit: number): void {
  if (req.complete || res.headersSent) {
    return;
  }
  const declared: string | undefined = req.headers['content-length'];
  const chunked: boolean = req.headers['transfer-encoding'] !== undefined;
  if (!chunked && (declared === undefined || declared === '0')) {
    return;
  }
  if (chunked || !limit || !(Number(declared) <= limit)) {
    res.setHeader('Connection', 'close');
  }
}

const queryReaders: WeakMap<Context<any>, boolean> = new WeakMap();
const queryPathRegExp: RegExp = /^query(\.|\[|$)/;

function readsQuery(context: RegisteredContext<any>): boolean {
  let reads: boolean | undefined = queryReaders.get(context);
  if (reads === undefined) {
    const paths: string[] = [
      ...authStrategies(context.auth).map((auth) => auth.inputProperty),
      ...accessControlRules(context.accessControl).flatMap((rule) => [
        rule.inputProperty,
        rule.compareWithProperty,
      ]),
    ].filter((path): path is string => typeof path === 'string');
    reads =
      Boolean(context.options?.allowUnknownFields) ||
      hasKeys(context.request.query) ||
      paths.some((path: string) => queryPathRegExp.test(path));
    queryReaders.set(context, reads);
  }
  return reads;
}

const bracketedIpv6WithPort: RegExp = /^\[([0-9a-fA-F:.]+)\](?::\d{1,5})?$/;
const ipv4WithPort: RegExp = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/;

/**
 * An X-Forwarded-For entry as an IP address, or undefined. The header is text a client can write,
 * so request.ip only ever takes a value that is an address (net.isIP); "203.0.113.7:51234" and
 * "[2001:db8::1]:443", which some proxies write, give the address without the port.
 */
export function forwardedAddress(entry: string): string | undefined {
  if (isIP(entry)) {
    return entry;
  }
  const match: RegExpExecArray | null = bracketedIpv6WithPort.exec(entry) || ipv4WithPort.exec(entry);
  return match && isIP(match[1]) ? match[1] : undefined;
}

const absoluteForm: RegExp = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/;

/**
 * The path and query of a request target. Clients normally send "/items?x=1" (origin-form), but
 * "http://host/items?x=1" (absolute-form) is valid too and must be accepted (RFC 9112 3.2.2); some
 * proxies and older clients send it. The scheme and host are dropped; an empty path is "/".
 */
export function requestTarget(url: string): string {
  if (url.charCodeAt(0) === 47) {
    return url;
  }
  const match: RegExpExecArray | null = absoluteForm.exec(url);
  if (!match) {
    return url;
  }
  const rest: string = url.slice(match[0].length);
  return rest.charCodeAt(0) === 47 ? rest : `/${rest}`;
}

export function clientIp(req: IncomingMessage, trustProxy?: boolean | number): string {
  const socketAddress: string = req.socket?.remoteAddress as string;
  const header: string | string[] | undefined = req.headers['x-forwarded-for'];
  if (!trustProxy || !header) {
    return socketAddress;
  }
  const forwarded: string[] = (Array.isArray(header) ? header.join(',') : header)
    .split(',')
    .map((address: string) => address.trim())
    .filter(Boolean);
  if (!forwarded.length) {
    return socketAddress;
  }
  if (trustProxy === true) {
    // the left-most address; entries that are not addresses are skipped, never returned
    for (const entry of forwarded) {
      const address: string | undefined = forwardedAddress(entry);
      if (address) {
        return address;
      }
    }
    return socketAddress;
  }
  // [client, proxy1, ..., socket]: step back trustProxy hops from the socket, never past the client
  const chain: string[] = [
    ...forwarded,
    socketAddress,
  ];
  const selected: string = chain[Math.max(0, chain.length - 1 - trustProxy)];
  return selected === socketAddress ? selected : (forwardedAddress(selected) ?? socketAddress);
}

/**
 * Response headers from the server options, CORS and the handler, later sources winning. Header
 * names are case-insensitive: a handler's `access-control-allow-origin` replaces the CORS
 * `Access-Control-Allow-Origin` instead of going out next to it (two values make browsers refuse
 * the response). Names are only folded when more than one source has headers, the rare case.
 */
// a header value, or the values of a header sent more than once (Set-Cookie)
type HeaderValues = Record<string, string | string[]>;

export function mergeHeaders(
  server: Record<string, string> | undefined,
  cors: Record<string, string> | undefined,
  handler: HeaderValues | undefined,
): HeaderValues {
  const headers: HeaderValues = {};
  const hasServer: boolean = hasKeys(server);
  const hasCors: boolean = hasKeys(cors);
  const hasHandler: boolean = hasKeys(handler);
  if ((hasServer ? 1 : 0) + (hasCors ? 1 : 0) + (hasHandler ? 1 : 0) <= 1) {
    // one source (the common case): a plain copy, the caller adds headers to it
    const only: HeaderValues | undefined = hasHandler ? handler : hasCors ? cors : server;
    // names of different lengths are different names: only two of one length may be two spellings of
    // one header (Content-Type and content-type), which would go out twice
    let lengths: number = 0;
    let suspect: boolean = false;
    for (const name in only) {
      const bit: number = 1 << (name.length & 31);
      suspect = suspect || (lengths & bit) !== 0;
      lengths |= bit;
      headers[name] = only[name];
    }
    if (!suspect) {
      return headers;
    }
    for (const name in headers) {
      delete headers[name];
    }
  }
  // lower-cased name -> the spelling currently in `headers`
  const spelling: Map<string, string> = new Map();
  for (const source of [
    server,
    cors,
    handler,
  ]) {
    for (const name in source) {
      const lower: string = name.toLowerCase();
      const previous: string | undefined = spelling.get(lower);
      if (previous !== undefined && previous !== name) {
        delete headers[previous];
      }
      spelling.set(lower, name);
      headers[name] = (source as HeaderValues)[name];
    }
  }
  return headers;
}

/**
 * Adds a Vary token without dropping one the handler set: every spelling of the header name
 * (Vary, vary, ...) is folded into a single Vary header, the handler's tokens first.
 */
function mergeVary(headers: HeaderValues, token: string) {
  const tokens: string[] = [];
  for (const name of Object.keys(headers)) {
    if (name.length === 4 && name.toLowerCase() === 'vary') {
      if (name !== 'Vary' || headers[name] !== token) {
        tokens.push(...String(headers[name]).split(','));
      }
      delete headers[name];
    }
  }
  const values: string[] = tokens.map((t: string) => t.trim()).filter(Boolean);
  const lower: string[] = values.map((t: string) => t.toLowerCase());
  if (!lower.includes('*') && !lower.includes(token.toLowerCase())) {
    values.push(token);
  }
  headers.Vary = values.join(', ');
}

/**
 * Access-Control-Allow-Methods of a preflight: the methods of the route that answered it, then every
 * other method the path is served for. One path can be served by routes registered under different
 * spellings (`/Users` and `/users` with caseSensitiveRoutes: false) or shapes (`PUT /users/:id` also
 * answers `/users/me`, next to `GET /users/me`); each such route only knew its own methods, so the
 * preflight left the others out and browsers blocked requests the server would have answered. HEAD is
 * listed only where a HEAD route exists, as before: browsers never ask for it.
 */
export function preflightMethods(own: string | undefined, served: readonly string[]): string {
  const methods: string[] = (own || HttpMethod.OPTIONS)
    .split(',')
    .map((method: string) => method.trim())
    .filter(Boolean);
  for (const method of served) {
    if (method !== HttpMethod.HEAD && !methods.includes(method)) {
      methods.push(method);
    }
  }
  return methods.join(', ');
}

/**
 * Access-Control-Expose-Headers of a response with credentials: '*' means a header of that name there,
 * so nothing was exposed. The headers the response has are named instead. A handler that set the
 * header itself, without '*', keeps it.
 */
function exposeByName(headers: HeaderValues): void {
  const own: string | undefined = Object.keys(headers).find(
    (name: string) => name.toLowerCase() === 'access-control-expose-headers',
  );
  if (
    own === undefined ||
    !String(headers[own])
      .split(/\s*,\s*/)
      .includes('*')
  ) {
    return;
  }
  headers[own] = Object.keys(headers)
    .filter((name: string) => !/^(access-control-|set-cookie$|vary$)/i.test(name))
    .join(', ');
}

export class RequestProcessor {
  private readonly options: RequestProcessorOptions;

  private swaggerIndex: string = '';
  private swaggerInitializer: string = '';
  // CORS header values that do not depend on the request, built on first use
  private corsStatic?: Record<string, string>;
  private swaggerJsonPath: string = '';
  private readonly serverSetsNoSniff: boolean;
  private readonly serverSetsCacheControl: boolean;
  private swaggerJson?: string;
  private swaggerJsonRevision: number = -1;
  private corsMethods: WeakMap<string[], { count: number; value: string }> = new WeakMap();
  // handlerTimeoutMs and bodyIdleTimeoutMs, without a timer per request (undefined: no limit)
  private readonly handlerDeadlines?: DeadlineTracker;
  private readonly bodyDeadlines?: DeadlineTracker;
  // the server's hooks; undefined without any, the one value a request without hooks looks at
  private readonly hooks?: CompiledHooks;
  // the counters of the server's rate limit; undefined without one
  private readonly limiter?: RateLimiter;
  private readonly limitPerEndpoint: boolean = false;
  // exposeHeaders has '*' together with allowedCredentials (see exposeByName)
  private readonly exposesAll: boolean = false;

  constructor(requestProcessorOptions: RequestProcessorOptions) {
    this.options = requestProcessorOptions;
    this.hooks = requestProcessorOptions.hooks;
    if (requestProcessorOptions.enableCors) {
      const cors = requestProcessorOptions.router.options.cors;
      this.exposesAll = Boolean(cors.allowedCredentials) && cors.exposeHeaders?.includes('*') === true;
    }
    if (requestProcessorOptions.rateLimit) {
      const { requests, windowMs, perEndpoint } = requestProcessorOptions.rateLimit;
      this.limiter = new RateLimiter(requests, windowMs);
      this.limitPerEndpoint = perEndpoint === true;
    }
    if (requestProcessorOptions.handlerTimeoutMs) {
      this.handlerDeadlines = new DeadlineTracker(requestProcessorOptions.handlerTimeoutMs);
    }
    if (requestProcessorOptions.bodyIdleTimeoutMs) {
      this.bodyDeadlines = new DeadlineTracker(requestProcessorOptions.bodyIdleTimeoutMs);
    }
    this.serverSetsNoSniff = Object.keys(requestProcessorOptions.headers || {}).some(
      (name: string) => name.toLowerCase() === NO_SNIFF_HEADER,
    );
    this.serverSetsCacheControl = Object.keys(requestProcessorOptions.headers || {}).some(
      (name: string) => name.toLowerCase() === 'cache-control',
    );
    if (requestProcessorOptions.openApiDoc?.enable) {
      const swaggerUiDirectory: string = swaggerUiAssetPath();
      // the document is served under the docs route, so it never takes a path of the API at the root
      this.swaggerJsonPath = openApiJsonPath(requestProcessorOptions.openApiDoc.route as string);
      // the two files that are rewritten are built once, not read from disk on every request
      this.swaggerIndex = swaggerIndexHtml(
        readFileSync(join(swaggerUiDirectory, 'index.html'), 'utf8'),
        requestProcessorOptions.openApiDoc.route as string,
        swaggerPageTitle(requestProcessorOptions.openApiDoc.info?.title),
      );
      this.swaggerInitializer = readFileSync(join(swaggerUiDirectory, SWAGGER_INITIALIZER_FILE_NAME), 'utf8').replace(
        'https://petstore.swagger.io/v2/swagger.json',
        this.swaggerJsonPath,
      );
    }
  }

  /**
   * Cache-Control of a docs response. The Swagger UI files only change with the swagger-ui-dist
   * version: a browser keeps them for a day instead of downloading the 1.5 MB bundle on every visit.
   * The page, its initializer and the document change with the API: always revalidated. A
   * Cache-Control set in the server's `headers` is kept as it is.
   */
  protected docsCaching(staticFile: boolean): Record<string, string> {
    if (this.serverSetsCacheControl) {
      return {};
    }
    return { 'Cache-Control': staticFile ? 'public, max-age=86400' : 'no-cache' };
  }

  /** The OpenAPI document as JSON text, serialised again only after a route was registered. */
  protected openApiJson(): string {
    const { router } = this.options;
    if (this.swaggerJson === undefined || this.swaggerJsonRevision !== router.revision) {
      this.swaggerJson = JSON.stringify(openApi32(router.openApiDocObject), jsonValue);
      this.swaggerJsonRevision = router.revision;
    }
    return this.swaggerJson;
  }

  protected respond(res: ServerResponse, response: Response<any>, backgroundHeaders?: Record<string, string>) {
    let responseBody: any;
    // as Node reads it (and as assertHandlerResponse accepted it): '204' and 204.5 are 204. Compared as
    // they were, such a status missed the checks below and went out with a Content-Type and a
    // Content-Length for a body that 204 and 304 never carry
    const statusCode: number = (response.statusCode as number) | 0;
    // bytes in an ArrayBuffer or a view of one (Float32Array, DataView, ...) are sent as they are:
    // JSON.stringify would turn an ArrayBuffer into {} and a typed array into {"0":...,"1":...}
    let body: any = binaryBody(response.body);
    // 204 and 304 have no body (RFC 9110 15.3.5, 15.4.5): Node drops one silently, and a type for it
    // would describe nothing. A stream that will not be read is closed
    if (statusCode === 204 || statusCode === 304) {
      destroyStreamBody(body);
      body = undefined;
    }
    const responseHeaders: HeaderValues = response.headers || {};
    const headers: HeaderValues = mergeHeaders(this.options.headers, backgroundHeaders, responseHeaders);
    let contentType: string | undefined;
    let hasContentLength: boolean = false;
    // the Content-Length the handler set, checked against the body below
    let declaredLength: string | undefined;
    if (backgroundHeaders?.Vary) {
      mergeVary(headers, backgroundHeaders.Vary);
    }
    let setsNoSniff: boolean = this.serverSetsNoSniff;
    for (const name in responseHeaders) {
      // only names of a matching length are lower-cased
      const length: number = name.length;
      const lower: string = length === 12 || length === 14 || length === 17 || length === 22 ? name.toLowerCase() : '';
      if (lower === 'content-type' && contentType === undefined) {
        const value: string | string[] = responseHeaders[name];
        contentType = Array.isArray(value) ? value[0] : value;
      } else if (lower === 'content-length' || lower === 'transfer-encoding') {
        hasContentLength = true;
        if (lower === 'content-length') {
          declaredLength = String(responseHeaders[name]).trim();
        }
      } else if (lower === NO_SNIFF_HEADER) {
        setsNoSniff = true;
      }
    }
    // Without it a browser may guess a type from the bytes: a JSON or text response holding markup
    // (an echoed value, an uploaded file) can then run as HTML. A header set by the handler or in
    // the server options wins.
    if (!setsNoSniff) {
      headers['X-Content-Type-Options'] = 'nosniff';
    }
    // cheapest checks first: most bodies are plain objects, strings or buffers
    const isRawBody: boolean =
      body === undefined ||
      body === null ||
      typeof body === 'string' ||
      Buffer.isBuffer(body) ||
      body instanceof Uint8Array;
    const isStreamBody: boolean = !isRawBody && typeof body.pipe === 'function' && isReadableStream(body);
    if (isStreamBody) {
      responseBody = body;
    } else if (
      contentType !== undefined &&
      contentType.startsWith(ContentType.JSON) &&
      // a string or bytes under a JSON Content-Type is an already serialised document
      !(typeof body === 'string' || Buffer.isBuffer(body) || body instanceof Uint8Array)
    ) {
      responseBody = JSON.stringify(body);
    } else if (!isRawBody) {
      // res.end() only accepts strings and buffers: serialise anything else as JSON
      if (!contentType) {
        // a Content-Type from the server's `headers` in another letter case (content-type) would go out
        // next to this one: the body is JSON, so this one replaces it
        for (const name in headers) {
          if (name.length === 12 && name !== 'Content-Type' && name.toLowerCase() === 'content-type') {
            delete headers[name];
          }
        }
        headers['Content-Type'] = ContentType.JSON;
      }
      responseBody = JSON.stringify(body);
    } else {
      responseBody = body;
    }
    // A known length avoids Transfer-Encoding: chunked (extra framing on every response).
    // 1xx/204/304 must not carry one; streams keep chunked encoding.
    if (!isStreamBody && !hasContentLength && statusCode >= 200 && statusCode !== 204 && statusCode !== 304) {
      headers['Content-Length'] =
        responseBody === undefined || responseBody === null
          ? '0'
          : typeof responseBody === 'string'
            ? String(Buffer.byteLength(responseBody))
            : String(responseBody.byteLength);
    }
    if (declaredLength !== undefined) {
      checkDeclaredLength(res, statusCode, declaredLength, isStreamBody, responseBody);
    }
    if (res.req) {
      settleUnreadBody(res.req, res, this.options.maxBodySizeBytes as number);
    }
    // the server is stopping: this is the last response on its connection. Kept alive, the connection
    // would hold stop() back for keepAliveTimeout after every request that was still running
    if (this.options.lifecycle?.stopping && !res.headersSent) {
      res.setHeader('Connection', 'close');
    }
    if (this.exposesAll && backgroundHeaders !== undefined) {
      exposeByName(headers);
    }
    const coding: ContentCoding | undefined =
      this.options.compression === undefined
        ? undefined
        : this.chooseCoding(res, statusCode, headers, responseBody, isStreamBody);
    if (isStreamBody) {
      const expected: number | undefined =
        declaredLength !== undefined && res.req?.method !== HttpMethod.HEAD && statusCode !== 304
          ? Number(declaredLength)
          : undefined;
      this.sendStream(res, statusCode, headers, responseBody, backgroundHeaders, expected, coding);
      return;
    }
    if (coding !== undefined && res.req?.method !== HttpMethod.HEAD) {
      this.sendCompressed(res, statusCode, headers, responseBody, coding, backgroundHeaders);
      return;
    }
    res.writeHead(statusCode, headers);
    res.end(responseBody);
  }

  /**
   * The coding this response is compressed with, its headers changed to say so, or undefined. A handler
   * keeps a response as it is with a Content-Encoding of its own or `Cache-Control: no-transform`. A
   * part of a file (206) is counted in the bytes of the original and never compressed.
   */
  private chooseCoding(
    res: ServerResponse,
    statusCode: number,
    headers: HeaderValues,
    body: string | Uint8Array | Readable | null | undefined,
    isStream: boolean,
  ): ContentCoding | undefined {
    const { threshold, encodings } = this.options.compression as Compression;
    if (body === undefined || body === null || statusCode === 206) {
      return undefined;
    }
    let type: string | undefined;
    let length: string | undefined;
    for (const name in headers) {
      const lower: string = name.toLowerCase();
      if (lower === 'content-type') {
        type = String(headers[name]);
      } else if (lower === 'content-length') {
        length = String(headers[name]);
      } else if (
        lower === 'content-encoding' ||
        lower === 'content-range' ||
        (lower === 'cache-control' && /(?:^|[\s,])no-transform(?:$|[\s,])/i.test(String(headers[name])))
      ) {
        return undefined;
      }
    }
    // the length of a stream is known only when the handler gives it
    if (type === undefined || !isCompressible(type) || (length !== undefined && Number(length) < threshold)) {
      return undefined;
    }
    // also for a client that gets it uncompressed: a cache has to keep the two apart
    mergeVary(headers, 'Accept-Encoding');
    const coding: ContentCoding | undefined = negotiateCoding(
      res.req?.headers['accept-encoding'] as string | undefined,
      encodings,
    );
    if (coding === undefined) {
      return undefined;
    }
    headers['Content-Encoding'] = coding;
    // the length of the original; the compressed one is known once it is done. Ranges count original bytes
    deleteHeader(headers, 'content-length');
    deleteHeader(headers, 'accept-ranges');
    weakenEtag(headers);
    return coding;
  }

  private sendCompressed(
    res: ServerResponse,
    statusCode: number,
    headers: HeaderValues,
    body: string | Uint8Array,
    coding: ContentCoding,
    backgroundHeaders?: Record<string, string>,
  ): void {
    const size: number = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength;
    compressBody(coding, body, size, (error: Error | null, compressed: Buffer) => {
      // outside the try/catch of the request: a header value Node refuses would end the process here
      try {
        if (res.destroyed) {
          return;
        }
        if (error) {
          throw error;
        }
        res.writeHead(statusCode, { ...headers, 'Content-Length': String(compressed.byteLength) });
        res.end(compressed);
      } catch (e) {
        this.logError(e as Error, 500, res.req);
        try {
          this.respondError(res, { statusCode: 500, message: 'Internal Server Error' }, backgroundHeaders);
        } catch {
          res.destroy();
        }
      }
    });
  }

  /**
   * Streams a body. A pending stream (fs.createReadStream) starts in its 'ready' event, outside the
   * request's try/catch: anything thrown there, such as writeHead() refusing a header value built
   * from request data ("filename=\"a\nb\""), would end the process. Every listener here catches,
   * answers 500 when the status line is not out yet, and destroys the stream so its file is closed.
   */
  protected sendStream(
    res: ServerResponse,
    statusCode: number,
    headers: HeaderValues,
    stream: Readable,
    backgroundHeaders?: Record<string, string>,
    // the Content-Length the handler set: the stream has to be exactly that long
    expectedBytes?: number,
    coding?: ContentCoding,
  ) {
    const fail = (error: unknown, clientError: AladoServerError): void => {
      stream.destroy();
      this.logError(error as Error, clientError.statusCode, res.req);
      try {
        this.respondError(res, clientError, backgroundHeaders);
      } catch (e) {
        // not even the error response could be written: drop the connection, keep the process
        this.logError(e as Error, 500, res.req);
        res.destroy();
      }
    };
    if (stream instanceof EventStreamBody) {
      stream.onLateError = (error: Error) => this.logError(error, 500, res.req);
    }
    const start = (): void => {
      stream.removeListener('error', failBeforeStart);
      try {
        res.writeHead(statusCode, headers);
      } catch (error) {
        fail(error, { statusCode: 500, message: 'Internal Server Error' });
        return;
      }
      if (res.req?.method === HttpMethod.HEAD) {
        // a HEAD response has no body: close the stream (and its file) without reading it
        stream.destroy();
        res.end();
        return;
      }
      // the source closed in the middle, without an error and with the client still there: a cut-off
      // answer, which is a failure of the server
      let cutOff: boolean = false;
      stream.once('close', () => {
        cutOff = !stream.readableEnded && !res.destroyed && !res.req?.socket?.destroyed;
      });
      const done = (error?: NodeJS.ErrnoException | null): void => {
        if (error) {
          // the client going away mid-response is not a server failure
          const clientLeft: boolean = error.code === 'ERR_STREAM_PREMATURE_CLOSE' && !cutOff;
          this.logError(
            cutOff && error.code === 'ERR_STREAM_PREMATURE_CLOSE'
              ? new Error('The stream body of the response closed before its end: the client got a part of it')
              : error,
            clientLeft ? 499 : 500,
            res.req,
          );
        }
      };
      const steps: Transform[] = [];
      if (stream.readableObjectMode) {
        steps.push(bytesGuard());
      }
      if (expectedBytes !== undefined && Number.isSafeInteger(expectedBytes)) {
        steps.push(lengthGuard(expectedBytes));
      }
      if (coding !== undefined) {
        steps.push(compressStream(coding));
      }
      pipeline(
        [
          stream,
          ...steps,
          res,
        ],
        done,
      );
    };
    // an object-mode stream may give anything: a database cursor gives documents, which res.write()
    // refuses by throwing outside every try/catch (the process ended on Node 22, the connection was
    // dropped on later versions). Its first item is looked at before the status line goes out, so a
    // stream of objects is answered with 500 and logged; an item further on ends the connection
    const startObjects = (): void => {
      const gone = (): void => {
        stream.destroy();
      };
      res.once('close', gone);
      stream.once('readable', () => {
        stream.removeListener('error', failBeforeStart);
        res.removeListener('close', gone);
        const first: unknown = stream.read();
        if (first !== null) {
          if (!isBytes(first)) {
            fail(notBytes(first), { statusCode: 500, message: 'Internal Server Error' });
            return;
          }
          stream.unshift(first);
        }
        start();
      });
      stream.once('error', failBeforeStart);
    };
    const failBeforeStart = (error: NodeJS.ErrnoException): void => {
      stream.removeListener('ready', start);
      fail(error, streamClientError(error));
    };
    if (stream.destroyed || stream.readableEnded) {
      // it gives nothing any more: pipeline() ended such a response by dropping its connection, without
      // a status, and a stream read to its end before went out as an empty 200
      const reason: Error =
        (stream as Readable & { errored?: Error | null }).errored ??
        new Error(
          `The stream body of the response was ${stream.destroyed ? 'closed' : 'read to its end'} before it was sent`,
        );
      fail(reason, res.destroyed ? { statusCode: 499, message: '' } : streamClientError(reason));
      return;
    }
    if ((stream as Readable & { pending?: boolean }).pending === true) {
      stream.once('ready', start);
      stream.once('error', failBeforeStart);
      return;
    }
    if (stream.readableObjectMode && res.req?.method !== HttpMethod.HEAD) {
      startObjects();
      return;
    }
    start();
  }

  protected respondError(res: ServerResponse, error: AladoServerError, headers: Record<string, string> = {}) {
    if (res.headersSent) {
      // too late for an error response: the status line is already on the wire
      res.destroy();
      return;
    }
    const { statusCode } = error;
    // a writeHead() that threw (an invalid header value from the handler) has already set the reason
    // phrase of its own status: "500 OK" would go out. Empty: Node uses the one of this status
    res.statusMessage = '';
    return this.respond(res, {
      statusCode,
      headers: { ...this.options.headers, ...headers, 'Content-Type': 'application/json' },
      body: errorBody(error),
    });
  }

  /**
   * Writes a response after the beforeSend hooks, the server's first and then the route's. Without
   * such hooks this is respond() and nothing else. It never rejects: a hook that throws, or a
   * response that cannot be written after it, is logged and answered as an error, without the hooks.
   */
  protected send(
    res: ServerResponse,
    request: Request | undefined,
    routeHooks: CompiledHooks | undefined,
    response: Response<any>,
    backgroundHeaders: Record<string, string> | undefined,
    label: string,
  ): void | Promise<void> {
    const first: BeforeSendHook[] | undefined = this.hooks?.beforeSend;
    const second: BeforeSendHook[] | undefined = routeHooks?.beforeSend;
    if ((first === undefined && second === undefined) || request === undefined) {
      return this.respond(res, response, backgroundHeaders);
    }
    return this.sendThroughHooks(res, request, first, second, response, backgroundHeaders, label);
  }

  /** An error response through the beforeSend hooks; without such hooks this is respondError(). */
  protected sendError(
    res: ServerResponse,
    request: Request | undefined,
    routeHooks: CompiledHooks | undefined,
    error: AladoServerError,
    backgroundHeaders: Record<string, string> | undefined,
    label: string,
    extraHeaders?: Record<string, string>,
  ): void | Promise<void> {
    if ((this.hooks?.beforeSend === undefined && routeHooks?.beforeSend === undefined) || request === undefined) {
      return this.respondError(
        res,
        error,
        extraHeaders ? { ...backgroundHeaders, ...extraHeaders } : backgroundHeaders,
      );
    }
    if (res.headersSent) {
      // too late for an error response: the status line is already on the wire
      res.destroy();
      return;
    }
    // as in respondError(): a writeHead() that threw has left the reason phrase of its own status
    res.statusMessage = '';
    return this.sendThroughHooks(
      res,
      request,
      this.hooks?.beforeSend,
      routeHooks?.beforeSend,
      {
        statusCode: error.statusCode,
        headers: { ...extraHeaders, 'Content-Type': 'application/json' },
        body: errorBody(error),
      },
      backgroundHeaders,
      label,
    );
  }

  private async sendThroughHooks(
    res: ServerResponse,
    request: Request,
    first: BeforeSendHook[] | undefined,
    second: BeforeSendHook[] | undefined,
    response: Response<any>,
    backgroundHeaders: Record<string, string> | undefined,
    label: string,
  ): Promise<void> {
    // a copy: a handler may return the same object, or the same headers, for every request
    let current: Response<any> = { ...response, headers: { ...response.headers } };
    // a stream body can fail while an async hook is awaited (a missing file, a lost connection), when
    // nothing reads it yet: an 'error' nobody listens to would end the process
    const failures: Map<unknown, unknown> = new Map();
    const watched: Set<unknown> = new Set();
    const watchBody = (body: any): void => {
      if (body !== null && typeof body === 'object' && !watched.has(body) && isReadableStream(body)) {
        watched.add(body);
        body.on('error', (error: unknown) => {
          failures.set(body, error);
        });
      }
    };
    watchBody(current.body);
    try {
      for (const hooks of [
        first,
        second,
      ]) {
        if (hooks === undefined) {
          continue;
        }
        for (let i: number = 0; i < hooks.length; i++) {
          const pending = hooks[i](request, current);
          const answer = (isThenable(pending) ? await pending : pending) as Response<any> | null | undefined;
          if (answer !== undefined && answer !== null) {
            assertHandlerResponse(answer, label, 'A beforeSend hook');
            if (answer.body !== current.body) {
              // the body it replaces will not be sent
              destroyStreamBody(current.body);
            }
            current = answer;
          }
          watchBody(current.body);
        }
      }
      assertHandlerResponse(current, label, 'After its beforeSend hooks, the response');
      if (failures.has(current.body)) {
        throw failures.get(current.body);
      }
      this.respond(res, current, backgroundHeaders);
    } catch (e) {
      try {
        destroyStreamBody(current.body);
        const clientError: AladoServerError = failures.has(current.body) ? streamClientError(e) : toClientError(e);
        this.logError(e as Error, clientError.statusCode, request.request);
        this.respondError(res, clientError, backgroundHeaders);
      } catch (failure) {
        // not even the error response could be written: drop the connection, keep the process
        this.logError(failure as Error, 500, request.request);
        res.destroy();
      }
    }
  }

  /**
   * Counts the request for its IP address and returns 0, or the seconds to wait when it is over the
   * limit: the limit of its route when the route has one (false: none), otherwise the server's.
   * Requests that match no route (404, 405, the docs) share one counter per address under perEndpoint.
   */
  private overLimit(route: Route<any> | undefined, ip: string): number {
    const own = route?.limiter;
    if (own === false) {
      return 0;
    }
    if (own !== undefined) {
      return own.hit(rateLimitClient(ip));
    }
    const server: RateLimiter | undefined = this.limiter;
    if (server === undefined) {
      return 0;
    }
    return server.hit(this.limitPerEndpoint ? rateLimitClient(ip) + (route?.limitKey ?? '|') : rateLimitClient(ip));
  }

  private tooManyRequests(
    res: ServerResponse,
    request: Request | undefined,
    routeHooks: CompiledHooks | undefined,
    retryAfter: number,
    backgroundHeaders: Record<string, string> | undefined,
    label: string,
  ): void | Promise<void> {
    return this.sendError(
      res,
      request,
      routeHooks,
      { statusCode: 429, message: 'Too Many Requests' },
      backgroundHeaders,
      label,
      { 'Retry-After': String(retryAfter) },
    );
  }

  /**
   * The beforeHandler hooks, the server's first and then the route's, and then the handler: one
   * promise, so handlerTimeoutMs covers the hooks and the handler together. A hook that returns a
   * response answers the request and the handler is not called.
   */
  private async callWithHooks(
    first: BeforeHandlerHook[] | undefined,
    second: BeforeHandlerHook[] | undefined,
    request: Request,
    handler: (request: Request) => Response<any> | Promise<Response<any>>,
    label: string,
  ): Promise<Response<any>> {
    for (const hooks of [
      first,
      second,
    ]) {
      if (hooks === undefined) {
        continue;
      }
      for (let i: number = 0; i < hooks.length; i++) {
        const answer = (await hooks[i](request)) as Response<any> | null | undefined;
        if (answer !== undefined && answer !== null) {
          assertHandlerResponse(answer, label, 'A beforeHandler hook');
          return answer;
        }
      }
    }
    return handler(request);
  }

  /**
   * Calls the onFinished hooks once nothing more is written for the request: the response's 'close'
   * comes after its end and also when the connection ends first. The hooks only observe: they run
   * outside the request, are not awaited, and one that fails is logged and stops nothing.
   */
  private watch(res: ServerResponse, exchange: Exchange): void {
    res.once('close', () => {
      const info = {
        statusCode: res.headersSent ? res.statusCode : 0,
        durationMs: performance.now() - exchange.startedAt,
        aborted: !res.writableFinished,
      };
      for (const hooks of [
        this.hooks?.onFinished,
        exchange.routeHooks?.onFinished,
      ]) {
        if (hooks === undefined) {
          continue;
        }
        for (let i: number = 0; i < hooks.length; i++) {
          this.callFinished(hooks[i], exchange.request, info);
        }
      }
    });
  }

  private callFinished(hook: OnFinishedHook, request: Request, info: Parameters<OnFinishedHook>[1]): void {
    try {
      const pending = hook(request, info);
      if (isThenable(pending)) {
        pending.then(undefined, (e: unknown) => this.logError(e as Error, 500, request.request));
      }
    } catch (e) {
      this.logError(e as Error, 500, request.request);
    }
  }

  /**
   * The request listener given to http.createServer. Node ends the process on a rejected promise, so
   * nothing thrown while a request is handled may leave here: whatever escapes handle() answers 500
   * when the status line is not out yet, otherwise the connection is dropped.
   */
  public process(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // a .catch on handle()'s own promise: no extra async frame on every request
    return this.handle(req, res).catch((e: unknown) => {
      this.logError(e as Error, 500, req);
      try {
        this.respondError(res, { statusCode: 500, message: 'Internal Server Error' });
      } catch {
        res.destroy();
      }
    });
  }

  protected async handle(req: IncomingMessage, res: ServerResponse) {
    // declared outside the try: an error thrown after the route is matched (an invalid or oversized
    // body, ...) still has to carry the CORS headers, or a browser client cannot read it
    let backgroundHeaders: Record<string, string> | undefined;
    // with hooks only: the request as the hooks see it, from before routing to onFinished
    let known: AladoRequest | undefined;
    let routeHooks: CompiledHooks | undefined;
    let exchange: Exchange | undefined;
    // "<METHOD> <path>" for the log
    let label: string = '';
    const hooks: CompiledHooks | undefined = this.hooks;
    // only read when an onFinished hook will ask for the duration
    const startedAt: number = hooks?.onFinished !== undefined || this.options.router.timed ? performance.now() : 0;
    try {
      const { router, openApiDoc, enableCors } = this.options;
      const { headers, method } = req;
      // only the path is normalised: the query string reaches the parser byte for byte
      // (collapsing '//' or dropping a trailing '/' would change values such as URLs or base64 tokens)
      const target: string = requestTarget(req.url as string);
      // a fragment is never part of a request target (RFC 9112 3.2): clients strip it, and a raw '#'
      // that arrives anyway would end up in the last path parameter or query value
      const fragment: number = target.indexOf('#');
      const rawUrl: string = fragment === -1 ? target : target.slice(0, fragment);
      const queryIndex: number = rawUrl.indexOf('?');
      const uri: string = clearRoutePath(queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex));
      const queryString: string = queryIndex === -1 ? '' : rawUrl.slice(queryIndex + 1);
      const url: string = queryIndex === -1 ? uri : `${uri || '/'}?${queryString}`;
      const ip: string = clientIp(req, this.options.trustProxy);
      const origin: string = (req.headers.origin as string) || '*';
      if (hooks !== undefined) {
        label = `${method} ${uri || '/'}`;
        // the route's parts (path, query, body, ...) are filled in once a route matched
        const request: AladoRequest = new AladoRequest(req, res, {
          ip,
          origin,
          method: method as HttpMethod,
          url,
          path: {},
          query: {},
        });
        known = request;
        if (hooks.onFinished !== undefined) {
          exchange = { request, startedAt };
          this.watch(res, exchange);
        }
        if (hooks.onRequest !== undefined) {
          // before routing, so before the docs and CORS preflights too
          let answer: Response<any> | null | undefined;
          try {
            for (let i: number = 0; i < hooks.onRequest.length && (answer === undefined || answer === null); i++) {
              const pending = hooks.onRequest[i](request);
              answer = (isThenable(pending) ? await pending : pending) as Response<any> | null | undefined;
            }
            if (answer !== undefined && answer !== null) {
              assertHandlerResponse(answer, label, 'An onRequest hook');
            }
          } catch (e) {
            // no route yet: the CORS headers that do not depend on one, so a browser can read the error
            backgroundHeaders = enableCors ? this.corsHeaders(undefined, origin) : undefined;
            throw e;
          }
          if (answer !== undefined && answer !== null) {
            backgroundHeaders = enableCors ? this.corsHeaders(undefined, origin) : undefined;
            return this.send(res, request, undefined, answer, backgroundHeaders, label);
          }
        }
      }
      // Process Open API routes (HEAD as GET: same status and headers, the body is not sent)
      if (openApiDoc?.enable && (method === HttpMethod.GET || method === HttpMethod.HEAD)) {
        // decoded: a docs route such as "/api docs" is requested as "/api%20docs"
        const pathname: string = decodedPath(uri);
        const swaggerFile: string | undefined =
          pathname === this.swaggerJsonPath ? undefined : resolveSwaggerUiFile(pathname, openApiDoc.route as string);
        // the docs are part of the API for a browser on another origin (a hosted Swagger UI, a client
        // generator): they carry the same CORS headers as any route. Built for docs requests only, so an
        // API request does not compute them twice
        const docsHeaders: Record<string, string> | undefined =
          enableCors && (pathname === this.swaggerJsonPath || swaggerFile)
            ? this.corsHeaders(undefined, origin)
            : undefined;
        if (this.limiter !== undefined && (pathname === this.swaggerJsonPath || swaggerFile)) {
          // the docs are requests like any other for the server's limit
          const retryAfter: number = this.overLimit(undefined, ip);
          if (retryAfter) {
            return this.tooManyRequests(res, known, undefined, retryAfter, docsHeaders, label);
          }
        }
        if (pathname === this.swaggerJsonPath) {
          return this.respond(
            res,
            {
              statusCode: 200,
              headers: { 'Content-Type': 'application/json', ...this.docsCaching(false) },
              body: this.openApiJson(),
            },
            docsHeaders,
          );
        }
        if (swaggerFile === 'index.html') {
          return this.respond(
            res,
            {
              statusCode: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8', ...this.docsCaching(false) },
              body: this.swaggerIndex,
            },
            docsHeaders,
          );
        }
        if (swaggerFile === SWAGGER_INITIALIZER_FILE_NAME) {
          return this.respond(
            res,
            {
              statusCode: 200,
              headers: { 'Content-Type': 'application/javascript; charset=utf-8', ...this.docsCaching(false) },
              body: this.swaggerInitializer,
            },
            docsHeaders,
          );
        }
        if (swaggerFile) {
          // swaggerFile is a bare name from the swagger-ui-dist listing, never a path from the URL
          const extension: string = swaggerFile.slice(swaggerFile.lastIndexOf('.') + 1);
          return this.respond(
            res,
            {
              statusCode: 200,
              headers: { 'Content-Type': swaggerContentTypes[extension], ...this.docsCaching(true) },
              body: createReadStream(join(swaggerUiAssetPath(), swaggerFile)),
            },
            docsHeaders,
          );
        }
      }
      // Process API routes
      // HEAD without a HEAD route: the GET route answers, and the body is not sent (RFC 9110 9.3.2)
      const route =
        router.match(method as HttpMethod, uri) ??
        (method === HttpMethod.HEAD ? router.match(HttpMethod.GET, uri) : undefined);
      if (enableCors) {
        backgroundHeaders = this.corsHeaders(route?.allowedMethods, origin);
      }
      if (!route) {
        if (this.limiter !== undefined) {
          // before 404 and 405: a client trying paths is counted too
          const retryAfter: number = this.overLimit(undefined, ip);
          if (retryAfter) {
            return this.tooManyRequests(res, known, undefined, retryAfter, backgroundHeaders, label);
          }
        }
        // the path exists for other methods: 405 with the methods it does accept (RFC 9110 15.5.6)
        const allowed: HttpMethod[] = router.methodsFor(uri);
        if (allowed.length) {
          return this.sendError(
            res,
            known,
            undefined,
            { statusCode: 405, message: 'Method Not Allowed' },
            backgroundHeaders,
            label,
            { Allow: allowed.join(', ') },
          );
        }
        // Not Found
        return this.sendError(
          res,
          known,
          undefined,
          { statusCode: 404, message: 'Not Found' },
          backgroundHeaders,
          label,
        );
      } else {
        // CORS
        if (enableCors && method === HttpMethod.OPTIONS) {
          if (known !== undefined) {
            known.route = route.info;
          }
          const response: Response<any> = await route.handler({ request: req, origin } as Request);
          // OPTIONS asks which methods a path accepts (RFC 9110 9.3.7): Allow answers it for any client,
          // also one that is not a browser and sends no Origin (CORS headers mean nothing to it)
          const allowed: HttpMethod[] = router.methodsFor(uri);
          return this.respond(
            res,
            allowed.length
              ? {
                  ...response,
                  headers: {
                    ...response.headers,
                    Allow: allowed.join(', '),
                    'Access-Control-Allow-Methods': preflightMethods(
                      response.headers?.['Access-Control-Allow-Methods'] as string | undefined,
                      allowed,
                    ),
                  },
                }
              : response,
            backgroundHeaders,
          );
        }

        const { context, handler, path } = route;

        // Process request, prepare data
        let query: any = {};

        if (queryString && readsQuery(context)) {
          query = queryParser(queryString);
        }

        routeHooks = route.hooks;
        // one created for the server's hooks goes on, so what they left in state stays
        const request: AladoRequest =
          known ??
          new AladoRequest(req, res, {
            ip,
            origin,
            method: method as HttpMethod,
            url,
            path,
            query,
            route: route.info,
          });
        if (known !== undefined) {
          request.path = path;
          request.query = query;
          request.route = route.info;
        } else {
          known = request;
        }
        if (routeHooks !== undefined) {
          label = `${method} ${uri || '/'}`;
          if (exchange !== undefined) {
            exchange.routeHooks = routeHooks;
          } else if (routeHooks.onFinished !== undefined) {
            exchange = { request, startedAt, routeHooks };
            this.watch(res, exchange);
          }
        }
        if (route.limiter !== undefined || this.limiter !== undefined) {
          // before authentication and before the body is read: a request over the limit costs nothing more
          const retryAfter: number = this.overLimit(route, ip);
          if (retryAfter) {
            return this.tooManyRequests(res, request, routeHooks, retryAfter, backgroundHeaders, label);
          }
        }
        if (route.malformedPath) {
          throw { ...malformedPathError };
        }
        // handlerTimeoutMs covers everything the request waits for after routing except receiving its
        // body (bodyIdleTimeoutMs covers that): an auth handler, an access-control handler or an async
        // validator that never settles is answered with 503 like a handler, instead of holding the
        // request (and stop()) for good. The clock starts at the first step that is awaited, so a
        // request answered synchronously costs nothing; once the 503 went out (timedOut), whatever the
        // steps do afterwards is ignored
        let timedOut: boolean = false;
        let deadline: Deadline | undefined;
        const deadlines: DeadlineTracker | undefined = this.handlerDeadlines;
        const startClock = (): void => {
          if (deadlines !== undefined && deadline === undefined) {
            deadline = deadlines.add(() => {
              timedOut = true;
              this.answerHandlerTimeout(
                res,
                `${method} ${uri || '/'}`,
                this.options.handlerTimeoutMs as number,
                backgroundHeaders,
                req,
              );
              // after the answer: what it cancels may take the handler to its end at once
              AladoRequest.abort(
                request,
                new DOMException(`Not answered within ${this.options.handlerTimeoutMs} ms`, 'TimeoutError'),
              );
            });
          }
        };
        const stopClock = (): void => {
          if (deadline !== undefined) {
            (deadlines as DeadlineTracker).remove(deadline);
            deadline = undefined;
          }
        };
        try {
          const stage: BodyStage = bodyStage(context);
          let bodyRead: boolean = !bodyMethods.has(method as string) || stage === 'none';
          const readBody = async (): Promise<void> => {
            if (bodyRead) {
              return;
            }
            bodyRead = true;
            // the time the body takes to arrive is the client's: not counted against handlerTimeoutMs
            const running: boolean = deadline !== undefined;
            stopClock();
            let r: any;
            try {
              r = await bodyParser(
                req,
                res,
                // the route's own limit, when it sets one
                (context.options?.maxBodySizeBytes ?? this.options.maxBodySizeBytes) as number,
                Boolean(context.options?.allowUnknownFields) || hasKeys(context.request.files),
                {
                  repeatedFiles: this.options.parsing?.repeatedFiles,
                  maxFilesPerField: this.options.parsing?.maxFilesPerField,
                  maxParts: this.options.parsing?.maxParts,
                  fieldNames: context.options?.allowUnknownFields ? undefined : declaredFileNames(context),
                },
                this.bodyDeadlines,
                wholeBody(context),
              );
            } finally {
              if (running) {
                startClock();
              }
            }
            // a JSON body may be false, 0, "" or null: a value the client sent, not a missing body
            if (r.body !== undefined) {
              request.body = r.body;
            } else {
              delete request.body;
            }
            const rawBody: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(r, 'rawBody');
            if (rawBody?.get) {
              // multipart: the text is built only if something reads request.rawBody
              Object.defineProperty(request, 'rawBody', rawBody);
            } else if (r.rawBody || (r.rawBody === '' && !r.rawBodyBytes && context.options?.rawBody)) {
              // rawBody: true: the text of an empty body is '', which a signature is computed over as well
              request.rawBody = r.rawBody;
            }
            if (r.formBody) {
              Object.defineProperty(request, FORM_BODY, { value: true });
            }
            if (r.rawBodyBytes) {
              request.rawBodyBytes = r.rawBodyBytes;
            }
            request.files = r.files;
          };
          // Authenticate
          if (context.auth) {
            if (stage === 'auth') {
              await readBody();
            }
            startClock();
            const authError: AladoServerError | undefined = await authenticate(context, request, (e: unknown) =>
              this.logError(e as Error, AladoRequest.isCancellation(request, e) ? 499 : authHandlerErrorStatus(e), req),
            );
            if (timedOut) {
              return;
            }
            if (authError) {
              return this.sendError(res, request, routeHooks, authError, backgroundHeaders, label);
            }
          }
          // Access control
          if (accessControlRules(context.accessControl).length) {
            if (stage === 'accessControl') {
              await readBody();
            }
            startClock();
            const accessError = await accessControlChecker(context, request);
            if (timedOut) {
              return;
            }
            if (accessError) {
              return this.sendError(res, request, routeHooks, accessError, backgroundHeaders, label);
            }
          }
          await readBody();
          // Validate request
          const refused: RefusedFields | undefined =
            this.options.validationErrors === 'all' ? new RefusedFields() : undefined;
          for (const key in context.request) {
            if (key === 'body' && wholeBody(context) !== undefined) {
              // a string or bytes: no fields to check, or to remove
              continue;
            }
            const result = validateRequestPart(
              key as keyof ContextRequest,
              context,
              request,
              (e: Error) => this.logError(e, 500, req),
              refused,
            );
            // only await when validators actually ran; a plain value needs no microtask
            let error: AladoServerError | undefined;
            if (result instanceof Promise) {
              startClock();
              error = await result;
              if (timedOut) {
                return;
              }
            } else {
              error = result;
            }
            if (error) {
              return this.sendError(res, request, routeHooks, error, backgroundHeaders, label);
            }
          }
          // Validate request (files)
          if (context.request.files) {
            const error: AladoServerError | undefined = validateRequestFiles(context, request, refused);
            if (error) {
              return this.sendError(res, request, routeHooks, error, backgroundHeaders, label);
            }
          }
          const invalid: AladoServerError | undefined = refused?.toError();
          if (invalid) {
            return this.sendError(res, request, routeHooks, invalid, backgroundHeaders, label);
          }
          try {
            const before: BeforeHandlerHook[] | undefined = hooks?.beforeHandler;
            const routeBefore: BeforeHandlerHook[] | undefined = routeHooks?.beforeHandler;
            const pending: Response<any> | Promise<Response<any>> =
              before === undefined && routeBefore === undefined
                ? handler(request)
                : this.callWithHooks(before, routeBefore, request, handler, `${method} ${uri || '/'}`);
            let response: Response<any>;
            if (deadlines && isThenable(pending)) {
              // a deadline in the shared tracker, not a timer per request (one cost alado about 15% of a
              // small route); its callback answers the 503 itself, so the handler is not wrapped either
              startClock();
              try {
                response = await pending;
              } finally {
                stopClock();
              }
              if (timedOut) {
                // the 503 went out: a stream body the handler returned late is never read, so its file
                // (or socket) is closed here instead of staying open
                destroyStreamBody((response as Response<any> | undefined)?.body);
                return;
              }
            } else {
              // no limit, or a handler that answered synchronously
              stopClock();
              response = isThenable(pending) ? await pending : pending;
            }
            assertHandlerResponse(response, `${method} ${uri || '/'}`);
            if (route.responseFilter !== undefined) {
              response = route.responseFilter(response);
            }
            return this.send(res, request, routeHooks, response, backgroundHeaders, label);
          } catch (e: any) {
            if (AladoRequest.isCancellation(request, e)) {
              // request.signal did its work: the client left, or the 503 went out and was logged
              this.logError(e, 499, req);
              if (!timedOut && !res.destroyed) {
                res.destroy();
              }
              return;
            }
            if (timedOut) {
              // often the reason for the timeout ("connect ETIMEDOUT"): the log showed the 503 only
              this.logError(e, toClientError(e).statusCode, req);
              return;
            }
            const clientError = toClientError(e);
            this.logError(e, clientError.statusCode, req);
            return this.sendError(res, request, routeHooks, clientError, backgroundHeaders, label);
          }
        } catch (e) {
          if (timedOut) {
            // the 503 went out: a step that failed afterwards has no one left to answer
            this.logError(e as Error, toClientError(e).statusCode, req);
            return;
          }
          throw e;
        } finally {
          // whatever ended the request (an answer, an error), its deadline must not fire later
          stopClock();
        }
      }
    } catch (e: any) {
      const clientError = toClientError(e);
      this.logError(e as Error, clientError.statusCode, req);
      return this.sendError(res, known, routeHooks, clientError, backgroundHeaders, label);
    }
  }

  protected corsHeaders(allowedMethods: string[] | undefined, origin: string): Record<string, string> {
    const cors = this.options.router.options.cors;
    if (!this.corsStatic) {
      this.corsStatic = corsStaticHeaders(cors);
    }
    let methods: string = '';
    if (allowedMethods) {
      // the array grows while routes are registered, so the cache is keyed on its length too
      let cached = this.corsMethods.get(allowedMethods);
      if (!cached || cached.count !== allowedMethods.length) {
        cached = { count: allowedMethods.length, value: allowedMethods.join(', ') };
        this.corsMethods.set(allowedMethods, cached);
      }
      methods = cached.value;
    }
    const headers: Record<string, string> = methods
      ? { 'Access-Control-Allow-Methods': methods, ...this.corsStatic }
      : { ...this.corsStatic };
    // an allowedOrigin function that fails allows no origin and is logged
    const allowOrigin: string | undefined = corsAllowOrigin(cors, origin === '*' ? undefined : origin, (e) =>
      this.logError(e as Error, 500),
    );
    if (allowOrigin !== undefined) {
      headers['Access-Control-Allow-Origin'] = allowOrigin;
    }
    // also when this origin is refused: the answer depends on the Origin header
    if (corsVariesByOrigin(cors)) {
      headers.Vary = 'Origin';
    }
    return headers;
  }

  /**
   * The 503 for a handler slower than handlerTimeoutMs. It runs in a timer, outside the request's
   * try/catch, so nothing thrown here may escape: an error response that cannot be written drops the
   * connection instead.
   */
  protected answerHandlerTimeout(
    res: ServerResponse,
    route: string,
    timeoutMs: number,
    backgroundHeaders?: Record<string, string>,
    req?: IncomingMessage,
  ) {
    try {
      this.logError(new Error(`Handler of ${route} did not answer within ${timeoutMs} ms`), 503, req ?? res.req);
      if (!res.headersSent) {
        // the handler may still be running: nothing more is read from this connection
        res.setHeader('Connection', 'close');
      }
      this.respondError(res, { statusCode: 503, message: 'Service Unavailable' }, backgroundHeaders);
    } catch {
      res.destroy();
    }
  }

  /**
   * Internal failures (5xx) are always logged: the client only gets a generic message, so the log
   * is the only place their cause shows up. Errors caused by the client (4xx thrown on purpose,
   * invalid or oversized bodies, a client leaving mid-response) are logged in verbose mode only.
   */
  protected logError(e: Error, statusCode: number, req?: IncomingMessage) {
    if (statusCode < 500 && !this.options.verbose) {
      return;
    }
    // sync or async, a logger that fails reports to the console and never ends the process. The
    // request it happened in goes along, so an error such as "db is down" can be traced to a route
    safeLog(this.options.logger, 'error', e, req ? requestLogContext(req) : undefined);
  }
}
