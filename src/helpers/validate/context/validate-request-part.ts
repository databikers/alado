import { AladoServerError, ContextRequest, PropertyDefinition, RegisteredContext } from '@dto';
import { readsRoot } from '../built-in/root-input';
import { isPrevalidated, validationRoot, validatorInput } from './request-input';
import { RefusedFields } from './refused-fields';

const nonProcessingRequestParts: Set<string> = new Set(['files']);
// parts that keep undeclared fields even when allowUnknownFields is off
const openRequestParts: Set<string> = new Set([
  // written by the auth handlers of the application, not by the client: checked, never stripped
  'auth',
  'headers',
  'rawBody',
]);

type RequestPartError = { statusCode: number; message: string } | undefined;

const hasOwn = (target: any, property: string): boolean =>
  target !== null && target !== undefined && Object.prototype.hasOwnProperty.call(target, property);

/**
 * The request part a converted or transformed value is written to. request.headers starts as Node's
 * own IncomingMessage.headers: written in place, a transform (trim, lower-case, a lookup) changed the
 * raw request too, for every hook, logger or library reading it. Headers are copied on the first
 * write, so the raw request keeps what the client sent.
 */
function writablePart(request: any, key: keyof ContextRequest): any {
  if (key === 'headers' && request.headers === request.request?.headers) {
    request.headers = { ...request.headers };
  }
  return request[key];
}

function isThenable(value: any): value is PromiseLike<any> {
  return value !== null && typeof value === 'object' && typeof value.then === 'function';
}

export function validateRequestPart(
  key: keyof ContextRequest,
  context: RegisteredContext<any>,
  request: any,
  // gets the exception of a validator or transform that throws (the client gets the field's error)
  onError?: (error: Error) => void,
  // given: a refused field is added here and the next one is checked, instead of being the answer
  refused?: RefusedFields,
): RequestPartError | Promise<RequestPartError> {
  if (nonProcessingRequestParts.has(key)) {
    return;
  }
  const definitions = context?.request[key];
  let hasDefinitions: boolean = false;
  for (const _ in definitions) {
    hasDefinitions = true;
    break;
  }
  if (!hasDefinitions) {
    if (!context.options?.allowUnknownFields && !openRequestParts.has(key)) {
      request[key] = {};
    }
    return;
  }
  // declared fields need an object to live in: a JSON array, string or number body would
  // otherwise reach the handler as-is (or fail with a 500 while unknown fields are removed)
  const part: unknown = request[key];
  if (part === undefined || part === null || part === '') {
    request[key] = {};
  } else if (typeof part !== 'object' || Array.isArray(part)) {
    const error = { statusCode: 400, message: `Invalid request ${key}: an object is expected` };
    if (refused) {
      refused.add(key, error);
      return;
    }
    return error;
  }
  return validateDeclaredProperties(key, context, request, onError, refused);
}

/**
 * Validates one declared property. Runs synchronously and only returns a Promise
 * when the validation handler or the transform does, so plain validators cost no microtasks.
 */
function validateProperty(
  key: keyof ContextRequest,
  property: string,
  definition: PropertyDefinition,
  request: any,
  // the fields of the part, for a validator with when() or match()
  root: Record<string, unknown> | undefined,
  onError?: (error: Error) => void,
): RequestPartError | Promise<RequestPartError> {
  const { validation, transform } = definition;
  const { required, handler, error } = validation;
  let part: any = request[key];
  const present: boolean = hasOwn(part, property);

  if (required && !present) {
    return error;
  }
  if (!handler || !present) {
    return;
  }
  const raw: unknown = part[property];
  // already accepted by its validator before authentication / access control: not run twice
  const accepted: boolean = isPrevalidated(request, key, property, raw);
  // query and path values are strings: a number()/bigint() validator gets them converted, and so
  // does the handler. A value that is not a well-formed number stays a string and fails validation.
  const input = validatorInput(key, definition, raw, request);
  const value: any = input.value;
  if (input.numeric) {
    part = writablePart(request, key);
    part[property] = value;
  }
  // the configured error, never the exception text (it may describe internals). The exception itself
  // is a bug in the validator or the transform: it goes to the logger, or it would only ever show up
  // as a 400 the client caused
  const report = (stage: 'validator' | 'transform', e: unknown): RequestPartError => {
    onError?.(
      new Error(`The ${stage} of ${key}.${property} threw: ${e instanceof Error ? e.message : String(e)}`, {
        cause: e,
      }),
    );
    return error;
  };
  const applyTransform = (): RequestPartError | Promise<RequestPartError> => {
    if (!transform) {
      return;
    }
    let transformed: any;
    try {
      transformed = transform.apply(request, [value]);
    } catch (e) {
      return report('transform', e);
    }
    if (isThenable(transformed)) {
      return Promise.resolve(transformed).then(
        (v: any): RequestPartError => {
          writablePart(request, key)[property] = v;
          return undefined;
        },
        (e: unknown) => report('transform', e),
      );
    }
    writablePart(request, key)[property] = transformed;
  };
  if (accepted) {
    return applyTransform();
  }
  let isValid: any;
  try {
    const callback: (...args: any[]) => unknown = handler;
    isValid = readsRoot(handler)
      ? callback.apply(request, [
          value,
          root,
        ])
      : callback.apply(request, [value]);
  } catch (e) {
    return report('validator', e);
  }
  if (isThenable(isValid)) {
    return Promise.resolve(isValid).then(
      (ok: any) => (ok ? applyTransform() : error),
      (e: unknown) => report('validator', e),
    );
  }
  if (!isValid) {
    return error;
  }
  return applyTransform();
}

function stripUnknownFields(key: keyof ContextRequest, context: RegisteredContext<any>, request: any) {
  if (context.options?.allowUnknownFields || openRequestParts.has(key)) {
    return;
  }
  const definitions: any = context.request[key];
  const part: any = request[key];
  if (part !== null && typeof part === 'object' && !Array.isArray(part) && definitions) {
    // copy instead of `delete`: deleting keys turns the object into a slow dictionary-mode
    // object, which the handler and JSON.stringify then pay for
    let unknown: boolean = false;
    for (const prop in part) {
      if (!Object.prototype.hasOwnProperty.call(definitions, prop)) {
        unknown = true;
        break;
      }
    }
    if (unknown) {
      const known: any = {};
      for (const prop in part) {
        if (Object.prototype.hasOwnProperty.call(definitions, prop)) {
          known[prop] = part[prop];
        }
      }
      request[key] = known;
    }
    return;
  }
  for (const prop in request[key]) {
    if (!definitions || !Object.prototype.hasOwnProperty.call(definitions, prop)) {
      delete request[key][prop];
    }
  }
}

async function finishAsync(
  key: keyof ContextRequest,
  context: RegisteredContext<any>,
  request: any,
  properties: string[],
  index: number,
  pending: Promise<RequestPartError>,
  root: Record<string, unknown> | undefined,
  onError?: (error: Error) => void,
  refused?: RefusedFields,
): Promise<RequestPartError> {
  let error: RequestPartError = await pending;
  if (error) {
    if (!refused) {
      return error;
    }
    refused.add(`${key}.${properties[index]}`, error);
  }
  for (let i: number = index + 1; i < properties.length; i++) {
    const property: string = properties[i];
    error = await validateProperty(
      key,
      property,
      context.request[key]?.[property] as PropertyDefinition,
      request,
      root,
      onError,
    );
    if (error) {
      if (!refused) {
        return error;
      }
      refused.add(`${key}.${property}`, error);
    }
  }
  stripUnknownFields(key, context, request);
}

function validateDeclaredProperties(
  key: keyof ContextRequest,
  context: RegisteredContext<any>,
  request: any,
  onError?: (error: Error) => void,
  refused?: RefusedFields,
): RequestPartError | Promise<RequestPartError> {
  const definitions: any = context.request[key];
  const properties: string[] = Object.keys(definitions);
  const root: Record<string, unknown> | undefined = validationRoot(key, definitions, request);
  for (let i: number = 0; i < properties.length; i++) {
    const property: string = properties[i];
    const result = validateProperty(key, property, definitions[property] as PropertyDefinition, request, root, onError);
    if (isThenable(result)) {
      return finishAsync(
        key,
        context,
        request,
        properties,
        i,
        result as Promise<RequestPartError>,
        root,
        onError,
        refused,
      );
    }
    if (result) {
      if (!refused) {
        return result as RequestPartError;
      }
      refused.add(`${key}.${property}`, result as AladoServerError);
    }
  }
  stripUnknownFields(key, context, request);
}
