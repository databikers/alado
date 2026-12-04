import { AladoServerOptions, CorsOptions, OpenApiDoc, OpenApiDocInfo } from '@options';
import { AladoServerLogger } from '@dto';
import { validateHeaderName, validateHeaderValue } from 'http';
import { validateSecurityHeaders } from '../../service/security-headers';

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
function validateOrigin(origin: string) {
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

function validateCors(cors: CorsOptions | undefined) {
  if (!cors || typeof cors !== 'object') {
    throw new Error('AladoServerOptions.cors should be an object');
  }
  if (typeof cors.enable !== 'boolean') {
    throw new Error('AladoServerOptions.cors.enable should be a boolean');
  } else if (!cors.enable) {
    return;
  }
  //maxAge
  if (
    Object.prototype.hasOwnProperty.apply(cors, ['allowedCredentials']) &&
    typeof cors.allowedCredentials !== 'boolean'
  ) {
    throw new Error('AladoServerOptions.cors.allowedCredentials should be a boolean');
  }
  if (
    Object.prototype.hasOwnProperty.apply(cors, ['maxAge']) &&
    (typeof cors.maxAge !== 'number' || !Number.isFinite(cors.maxAge) || cors.maxAge < 0)
  ) {
    throw new Error('AladoServerOptions.cors.maxAge should be a positive number');
  }
  for (const key in cors) {
    switch (key) {
      case 'allowedOrigin':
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
        if (!Array.isArray(cors[key]) || cors[key].some((item) => typeof item !== 'string')) {
          throw new Error(`AladoServerOptions.cors.${key} should be an array of string`);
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
  if (Object.prototype.hasOwnProperty.apply(options, ['verbose']) && typeof options.verbose !== 'boolean') {
    throw new Error('AladoServerOptions.verbose should be a boolean');
  }
}

function validateMaxBodySize(options: AladoServerOptions) {
  if (
    Object.prototype.hasOwnProperty.apply(options, ['maxBodySizeBytes']) &&
    // NaN would pass a "< 0" test and then count as "no limit"
    (typeof options.maxBodySizeBytes !== 'number' ||
      !Number.isFinite(options.maxBodySizeBytes) ||
      options.maxBodySizeBytes < 0)
  ) {
    throw new Error('AladoServerOptions.maxBodySizeBytes should be a positive number');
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
}

export function validateAladoOptions(options: AladoServerOptions) {
  const { port, cors, openApiDoc, logger, verbose, maxBodySizeBytes } = options;
  validatePort(port);
  validateCors(cors);
  validateOpenApiDoc(openApiDoc);
  validateHeaders(options.headers);
  validateLogger(logger);
  validateVerbose(options);
  validateMaxBodySize(options);
  validateTrustProxy(options);
  validateCaseSensitiveRoutes(options);
  validateParsing(options);
  validateHandlerTimeout(options);
}
