import { AladoServerOptions, CorsOptions, OpenApiDoc, OpenApiDocInfo } from '@options';
import { AladoServerLogger } from '@dto';
import { validateHeaderName, validateHeaderValue } from 'http';
import { maxTimerMs } from '@const';
import { framingHeaders, validateSecurityHeaders } from '../../service/security-headers';

function validatePort(port: number) {
  if (typeof port !== 'number') {
    throw new Error('AladoServerOptions.port should be a number');
  }
  // Number.isInteger: NaN passes every comparison above (NaN - NaN is NaN, falsy), and start() then
  // threw from listen() instead of handing the error to its callback
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('AladoServerOptions.port should be a whole number from 0 to 65535');
  }
}

const originRegExp: RegExp = /^[a-z][a-z0-9+.-]*:\/\/[^/?#\s]+$/;

/**
 * Browsers send an origin as scheme://host[:port], lower-cased, without a path or a trailing slash,
 * and it is compared as text: "https://app.example.com/" or "https://App.Example.com" could never
 * match, so every request from that site would be refused with nothing pointing at the setting.
 */
export function validateOrigin(origin: string) {
  if (origin === '*' || origin === 'null') {
    return;
  }
  let normalized: string | undefined;
  if (/^https?:\/\//i.test(origin)) {
    try {
      normalized = new URL(origin).origin;
    } catch {
      normalized = undefined;
    }
  }
  if (!originRegExp.test(origin) || (normalized !== undefined && normalized !== origin)) {
    throw new Error(
      `AladoServerOptions.cors.allowedOrigin "${origin}" is not an origin: use scheme://host[:port] in lower case, ` +
        `without a path or a trailing slash${normalized && normalized !== 'null' ? ` ("${normalized}")` : ''}`,
    );
  }
}

const corsKeys: readonly string[] = [
  'enable',
  'allowedOrigin',
  'allowedHeaders',
  'exposeHeaders',
  'allowedCredentials',
  'maxAge',
];

function validateCors(cors: CorsOptions | undefined) {
  if (!cors || typeof cors !== 'object') {
    throw new Error('AladoServerOptions.cors should be an object');
  }
  // a name that is not an option was ignored: `allowedOrigins` (for allowedOrigin) left the default,
  // '*', so every origin was allowed while the list written in the options allowed nothing
  for (const key of Object.keys(cors)) {
    if (key === 'allowedMethods') {
      throw new Error(
        'AladoServerOptions.cors.allowedMethods is not an option: a path allows the methods it has routes for',
      );
    }
    if (!corsKeys.includes(key)) {
      throw new Error(`AladoServerOptions.cors.${key} is not an option: use ${corsKeys.join(', ')}`);
    }
  }
  if (typeof cors.enable !== 'boolean') {
    throw new Error('AladoServerOptions.cors.enable should be a boolean');
  } else if (!cors.enable) {
    return;
  }
  //maxAge
  if (cors.allowedCredentials !== undefined && typeof cors.allowedCredentials !== 'boolean') {
    throw new Error('AladoServerOptions.cors.allowedCredentials should be a boolean');
  }
  if (
    cors.maxAge !== undefined &&
    (typeof cors.maxAge !== 'number' || !Number.isFinite(cors.maxAge) || cors.maxAge < 0)
  ) {
    throw new Error('AladoServerOptions.cors.maxAge should be a positive number');
  }
  for (const key in cors) {
    switch (key) {
      case 'allowedOrigin':
        // undefined stays an error here, unlike the other options: the default is '*', so a variable
        // that is not set would open the API to every origin
        // a function is checked when it is called: its value can change
        if (typeof cors[key] === 'function') {
          break;
        }
        if (
          (typeof cors[key] !== 'string' &&
            !(
              Array.isArray(cors[key]) &&
              (cors[key] as string[]).every((origin) => typeof origin === 'string' && !!origin)
            )) ||
          !cors[key]
        ) {
          throw new Error(
            'AladoServerOptions.cors.allowedOrigin should be a non-empty string, a list of them or a function returning one',
          );
        }
        for (const origin of Array.isArray(cors[key]) ? (cors[key] as string[]) : [cors[key] as string]) {
          validateOrigin(origin);
        }
        break;
      case 'allowedHeaders':
      case 'exposeHeaders':
        if (cors[key] === undefined) {
          break;
        }
        if (!Array.isArray(cors[key]) || cors[key].some((item) => typeof item !== 'string')) {
          throw new Error(`AladoServerOptions.cors.${key} should be an array of string`);
        }
        // the list is joined into one response header: a name Node refuses (a line break, a space, an
        // empty string) made writeHead() throw, so every response of the API was a 500
        for (const item of cors[key]) {
          if (item === '*') {
            continue;
          }
          try {
            validateHeaderName(item);
          } catch {
            throw new Error(
              `AladoServerOptions.cors.${key}: ${JSON.stringify(item)} is not a header name (letters, digits and "-", or "*")`,
            );
          }
        }
        break;
    }
  }
  // '*' with allowedCredentials is accepted: the request's own Origin is sent back (see corsAllowOrigin)
}

// errors name the option as it is written: AladoServerOptions.openApiDoc
function validateOpenApiDoc(openApiDoc: OpenApiDoc | undefined) {
  if (!openApiDoc || typeof openApiDoc !== 'object') {
    throw new Error('AladoServerOptions.openApiDoc should be an object');
  }
  if (typeof openApiDoc?.enable !== 'boolean') {
    throw new Error('AladoServerOptions.openApiDoc.enable should be a boolean');
  } else if (!openApiDoc.enable) {
    return;
  }
  if (typeof openApiDoc.route !== 'string') {
    throw new Error("AladoServerOptions.openApiDoc.route should be a string, the path of the docs (such as '/docs')");
  }
  // typeof null and typeof [] are 'object' too: neither is an info object
  const { info } = openApiDoc;
  if (!info || typeof info !== 'object' || Array.isArray(info)) {
    throw new Error('AladoServerOptions.openApiDoc.info should be an object ({ title, version, description })');
  }
  for (const key in info) {
    if (typeof info[key as keyof OpenApiDocInfo] !== 'string') {
      throw new Error(`AladoServerOptions.openApiDoc.info.${key} should be a string`);
    }
  }
}

/**
 * `headers` go out with every response. A name or value Node refuses (a line break, a space in the
 * name) would make every response fail to be written, and the client would only see its connection
 * reset: refused here, at startup, naming the header.
 */
function validateHeaders(headers: unknown) {
  if (headers === undefined) {
    return;
  }
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
    throw new Error('AladoServerOptions.headers should be an object of header names and string values');
  }
  for (const [
    name,
    value,
  ] of Object.entries(headers)) {
    if (typeof value !== 'string') {
      throw new Error(`AladoServerOptions.headers["${name}"] should be a string`);
    }
    // Content-Length: 5 next to the real length, or Transfer-Encoding next to Content-Length, lets a
    // proxy and the client disagree on where a response ends
    if (framingHeaders.has(name.toLowerCase())) {
      throw new Error(
        `AladoServerOptions.headers["${name}"]: this header describes one message or its connection and is set ` +
          `for each response; it cannot be the same for every response`,
      );
    }
    try {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    } catch (e) {
      throw new Error(`AladoServerOptions.headers["${name}"]: ${(e as Error).message}`, { cause: e });
    }
  }
}

function validateLogger(logger: AladoServerLogger | undefined) {
  if (!logger) {
    return;
  } else if (typeof logger !== 'object') {
    throw new Error('AladoServerOptions.logger should be an object');
  }
  if (typeof logger.log !== 'function') {
    throw new Error('AladoServerOptions.logger.log should be a function');
  }
}

function validateVerbose(options: AladoServerOptions) {
  if (options.verbose !== undefined && typeof options.verbose !== 'boolean') {
    throw new Error('AladoServerOptions.verbose should be a boolean');
  }
}

function validateMaxBodySize(options: AladoServerOptions) {
  if (
    options.maxBodySizeBytes !== undefined &&
    // NaN would pass a "< 0" test and then count as "no limit"
    (typeof options.maxBodySizeBytes !== 'number' ||
      !Number.isFinite(options.maxBodySizeBytes) ||
      options.maxBodySizeBytes < 0)
  ) {
    throw new Error('AladoServerOptions.maxBodySizeBytes should be a positive number');
  }
  // a body has a whole number of bytes: 1.5 or 1e6 + 0.5 was a limit no body could be exactly at
  if (options.maxBodySizeBytes !== undefined && !Number.isInteger(options.maxBodySizeBytes)) {
    throw new Error('AladoServerOptions.maxBodySizeBytes should be a whole number of bytes');
  }
}

/**
 * `host` and `backlog` go to server.listen(): a host that is not a string (a number, an empty
 * string) and a negative or fractional backlog were accepted, then listened on an address or with a
 * queue length nobody asked for, or failed only when start() ran.
 */
function validateListenOptions(options: AladoServerOptions) {
  const { host, backlog } = options;
  if (host !== undefined && (typeof host !== 'string' || !host.trim())) {
    throw new Error('AladoServerOptions.host should be a non-empty string: an IP address or a host name');
  }
  if (backlog !== undefined && (typeof backlog !== 'number' || !Number.isInteger(backlog) || backlog < 0)) {
    throw new Error('AladoServerOptions.backlog should be a whole number from 0 (0 for the default)');
  }
}

function validateTrustProxy(options: AladoServerOptions) {
  const { trustProxy } = options;
  if (
    trustProxy !== undefined &&
    typeof trustProxy !== 'boolean' &&
    !(typeof trustProxy === 'number' && Number.isInteger(trustProxy) && trustProxy >= 0)
  ) {
    throw new Error('AladoServerOptions.trustProxy should be a boolean or a non-negative integer');
  }
}

function validateCaseSensitiveRoutes(options: AladoServerOptions) {
  if (options.caseSensitiveRoutes !== undefined && typeof options.caseSensitiveRoutes !== 'boolean') {
    throw new Error('AladoServerOptions.caseSensitiveRoutes should be a boolean');
  }
}

function validateParsing(options: AladoServerOptions) {
  const { parsing } = options;
  if (parsing === undefined) {
    return;
  }
  if (!parsing || typeof parsing !== 'object' || Array.isArray(parsing)) {
    throw new Error('AladoServerOptions.parsing should be an object');
  }
  const { maxFilesPerField, maxParts } = parsing;
  if (maxFilesPerField !== undefined && (!Number.isInteger(maxFilesPerField) || maxFilesPerField < 0)) {
    throw new Error('AladoServerOptions.parsing.maxFilesPerField should be a whole number, 0 for no limit');
  }
  if (maxParts !== undefined && (!Number.isInteger(maxParts) || maxParts < 0)) {
    throw new Error('AladoServerOptions.parsing.maxParts should be a whole number, 0 for no limit');
  }
  if (parsing.repeatedFiles !== undefined && parsing.repeatedFiles !== 'last' && parsing.repeatedFiles !== 'array') {
    throw new Error("AladoServerOptions.parsing.repeatedFiles should be 'last' or 'array'");
  }
}

function validateValidationErrors({ validationErrors }: AladoServerOptions) {
  if (validationErrors !== undefined && validationErrors !== 'first' && validationErrors !== 'all') {
    throw new Error("AladoServerOptions.validationErrors should be 'first' or 'all'");
  }
}

function validateHandlerTimeout(options: AladoServerOptions) {
  const { handlerTimeoutMs } = options;
  if (handlerTimeoutMs !== undefined && !(Number.isFinite(handlerTimeoutMs) && handlerTimeoutMs >= 0)) {
    throw new Error('AladoServerOptions.handlerTimeoutMs should be a number of milliseconds, 0 for no limit');
  }
  validateSecurityHeaders(options.securityHeaders);
  const { bodyIdleTimeoutMs } = options;
  if (bodyIdleTimeoutMs !== undefined && !(Number.isFinite(bodyIdleTimeoutMs) && bodyIdleTimeoutMs >= 0)) {
    throw new Error('AladoServerOptions.bodyIdleTimeoutMs should be a number of milliseconds, 0 for no limit');
  }
  const { stopTimeoutMs } = options;
  // setTimeout() takes a longer delay for 1 ms: every running request would be cut off at once
  if (
    stopTimeoutMs !== undefined &&
    !(Number.isFinite(stopTimeoutMs) && stopTimeoutMs >= 0 && stopTimeoutMs <= maxTimerMs)
  ) {
    throw new Error(
      `AladoServerOptions.stopTimeoutMs should be a number of milliseconds up to ${maxTimerMs}, 0 for no limit`,
    );
  }
}

/**
 * `ssl: { key: process.env.KEY, cert: process.env.CERT }` with the variables not set started an HTTPS
 * server without a certificate: startup reported success and every connection failed in the handshake.
 */
function validateSsl(options: AladoServerOptions) {
  const ssl = options.ssl as Record<string, unknown> | undefined;
  if (!ssl || typeof ssl !== 'object') {
    return;
  }
  const empty: string[] = [
    'key',
    'cert',
    'pfx',
  ].filter((name: string) => name in ssl && !ssl[name]);
  // the server is created from both (serverOptions may hold the credentials)
  const all: Record<string, unknown> = { ...ssl, ...(options.serverOptions as object | undefined) };
  if (empty.length && !all.pfx && !(all.key && all.cert)) {
    throw new Error(
      `AladoServerOptions.ssl.${empty[0]} is ${JSON.stringify(ssl[empty[0]]) ?? 'undefined'}: ` +
        `HTTPS needs key and cert (or pfx); leave ssl out for HTTP`,
    );
  }
}

export function validateAladoOptions(options: AladoServerOptions) {
  const { port, cors, openApiDoc, logger, verbose, maxBodySizeBytes } = options;
  validatePort(port);
  validateListenOptions(options);
  validateCors(cors);
  validateOpenApiDoc(openApiDoc);
  validateHeaders(options.headers);
  validateLogger(logger);
  validateVerbose(options);
  validateMaxBodySize(options);
  validateTrustProxy(options);
  validateCaseSensitiveRoutes(options);
  validateParsing(options);
  validateValidationErrors(options);
  validateHandlerTimeout(options);
  validateSsl(options);
}
