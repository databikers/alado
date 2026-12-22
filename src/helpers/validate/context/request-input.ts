import { ContextRequest, PropertyDefinition } from '@dto';
import { parseJson } from '../../parser/json-parser';
import { readsRoot } from '../built-in/root-input';
import {
  NumericInputType,
  listInput,
  numericInput,
  numericItemsInput,
  toNumericInput,
} from '../built-in/numeric-input';

/**
 * The value a declared validator sees. Query and path values, and the fields of a form body, are
 * strings: a number()/bigint() validator gets them converted (`numeric` tells the caller to store the converted value). An
 * isJSON field gets the parsed JSON, from the same parser as JSON bodies, so a field such as
 * {"__proto__":{...}} never reaches a validator or a transform with an own __proto__ key.
 */
// set on a request whose body came from a form (urlencoded or multipart): its fields are text
export const FORM_BODY: unique symbol = Symbol('alado.formBody');

// parts whose values are always text, so a number has to be converted before it can be validated.
// Header values are text too: number() on X-Page-Size or X-Count could never pass before
function isTextPart(key: string, request: any): boolean {
  return key === 'query' || key === 'path' || key === 'headers' || (key === 'body' && request?.[FORM_BODY] === true);
}

export function validatorInput(
  key: string,
  definition: PropertyDefinition,
  raw: unknown,
  request?: any,
): { value: unknown; numeric: boolean } {
  let value: unknown = raw;
  let numeric: boolean = false;
  const numericType: NumericInputType | undefined = (definition.validation?.handler as any)?.[numericInput];
  if (numericType && typeof value === 'string' && isTextPart(key, request)) {
    value = toNumericInput(numericType, value);
    numeric = typeof value !== 'string';
  }
  if (
    typeof value === 'string' &&
    value !== '' &&
    (key === 'query' || key === 'body') &&
    !definition.isJSON &&
    (definition.validation?.handler as any)?.[listInput] === true &&
    isTextPart(key, request)
  ) {
    // ?ids=1 next to ?ids=1&ids=2, a multi-select with one choice: the text cannot tell a list of one
    // from a single value, the validator can
    value = [value];
    numeric = true;
  }
  const itemsType: NumericInputType | undefined = (definition.validation?.handler as any)?.[numericItemsInput];
  if (itemsType && Array.isArray(value) && isTextPart(key, request)) {
    // a repeated query key or form field gives an array of strings: items(number()) gets them converted
    const converted: unknown[] = value.map((item: unknown) => toNumericInput(itemsType, item));
    if (converted.some((item: unknown, i: number) => item !== (value as unknown[])[i])) {
      value = converted;
      numeric = true;
    }
  }
  if (definition.isJSON && typeof value === 'string') {
    try {
      value = parseJson(value);
    } catch {
      // the validator gets the raw string
    }
  }
  return { value, numeric };
}

/**
 * What when() and match() look at when they validate a field: the other fields of its request part, as
 * their own validators see them (a number in the query is a number). undefined when no field of the
 * part has such a rule. Built before anything is transformed, so the order of the fields does not matter.
 */
export function validationRoot(
  key: string,
  definitions: Record<string, PropertyDefinition> | undefined,
  request: any,
): Record<string, unknown> | undefined {
  let needed: boolean = false;
  for (const name in definitions) {
    needed = needed || readsRoot(definitions[name]?.validation?.handler);
  }
  const part: any = request[key];
  if (!needed || part === null || typeof part !== 'object') {
    return undefined;
  }
  const root: Record<string, unknown> = { ...part };
  for (const name of Object.keys(definitions as object)) {
    if (Object.prototype.hasOwnProperty.call(part, name)) {
      const definition: PropertyDefinition = (definitions as Record<string, PropertyDefinition>)[name];
      root[name] = validatorInput(key, definition, part[name], request).value;
    }
  }
  return root;
}

// "<part>.<name>" -> the raw value that already passed its declared validator, kept on the request
// itself (not in a WeakMap: an entry per short-lived request is costly for the garbage collector)
const PREVALIDATED: unique symbol = Symbol('alado.prevalidated');

type Prevalidated = Record<string, unknown>;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return value !== null && typeof value === 'object' && typeof (value as any).then === 'function';
}

/** Whether request[key][property] still holds a value its declared validator accepted earlier. */
export function isPrevalidated(request: any, key: string, property: string, raw: unknown): boolean {
  const values: Prevalidated | undefined = request[PREVALIDATED];
  return values !== undefined && raw !== undefined && values[`${key}.${property}`] === raw;
}

function remember(request: any, key: string, property: string, raw: unknown): true {
  let values: Prevalidated | undefined = request[PREVALIDATED];
  if (values === undefined) {
    values = Object.create(null) as Prevalidated;
    Object.defineProperty(request, PREVALIDATED, { value: values });
  }
  values[`${key}.${property}`] = raw;
  return true;
}

/**
 * Runs the validator declared for request[key][property] ahead of request validation (for the auth
 * input and access-control inputs, which are read before it). `undefined` when no validator is
 * declared. An accepted value is remembered, so request validation does not run the validator
 * again for it (a slow or side-effecting validator runs once per request). Synchronous unless the
 * validator returns a promise.
 */
export function checkDeclaredInput(
  request: any,
  definitions: ContextRequest | undefined,
  key: string,
  property: string,
  raw: unknown,
): boolean | undefined | Promise<boolean> {
  const definition: PropertyDefinition | undefined = (definitions as any)?.[key]?.[property];
  const handler = definition?.validation?.handler;
  if (typeof handler !== 'function') {
    return undefined;
  }
  let result: unknown;
  try {
    const { value } = validatorInput(key, definition as PropertyDefinition, raw, request);
    const callback: (...args: any[]) => unknown = handler;
    result = readsRoot(handler)
      ? callback.apply(request, [
          value,
          validationRoot(key, (definitions as any)[key], request),
        ])
      : callback.apply(request, [value]);
  } catch {
    return false;
  }
  if (isThenable(result)) {
    return Promise.resolve(result).then(
      (ok: unknown) => (ok ? remember(request, key, property, raw) : false),
      () => false,
    );
  }
  return result ? remember(request, key, property, raw) : false;
}
