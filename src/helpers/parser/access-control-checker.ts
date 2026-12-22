import { timingSafeEqual } from 'crypto';
import { AccessControlConfig, AladoServerError, Context } from '@dto';
import { getProperty } from '../accessor';
import { checkDeclaredInput, validatorInput } from '../validate/context/request-input';
import { accessControlAlternatives } from '../service/access-control-alternatives';

const isMissing = (value: unknown): boolean => value === undefined || value === null;

/**
 * `===`, but two strings are compared in constant time: a rule often compares a secret (an API key
 * header with expectedValue), and a comparison that stops at the first different character tells
 * how much of a guess was right. Only the length can still be told apart.
 */
function sameValue(expected: unknown, provided: unknown): boolean {
  if (typeof expected !== 'string' || typeof provided !== 'string') {
    return expected === provided;
  }
  const a: Buffer = Buffer.from(expected);
  const b: Buffer = Buffer.from(provided);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

// request parts a client writes; anything else (auth.*) is set by the application
const clientParts: Set<string> = new Set([
  'headers',
  'query',
  'path',
  'body',
]);

/**
 * A rule reads its input before request validation runs, so a value from the request itself is
 * checked first, as the auth input is: a JSON body could otherwise hand an object such as
 * {"$ne": null} (a NoSQL operator) to transformInputProperty or accessControlHandler. A field with
 * a declared validator (`body.ownerId` with `ownerId` in the body DTO) is checked by it, once; any
 * other request value has to be a plain string, number, boolean or bigint. Missing values are left
 * to the rule (a comparison with a missing value already denies access).
 */
function isValidRuleInput(
  context: Context<any>,
  request: any,
  path: string,
  value: unknown,
): boolean | Promise<boolean> {
  // `body[ownerId]` reads the same value as `body.ownerId` (getProperty takes both): split on both, or a
  // bracketed path would skip the check and hand {"$ne": null} to the rule
  const segments: string[] = path.replace(/\]/g, '').split(/[.[]/);
  if (!clientParts.has(segments[0]) || isMissing(value)) {
    return true;
  }
  if (segments.length === 2) {
    const declared: boolean | undefined | Promise<boolean> = checkDeclaredInput(
      request,
      context.request,
      segments[0],
      segments[1],
      value,
    );
    if (declared !== undefined) {
      return declared;
    }
  }
  return [
    'string',
    'number',
    'boolean',
    'bigint',
  ].includes(typeof value);
}

/**
 * A request value as the handler will get it. Rules run before request validation, where query, path,
 * header and form values are still text: `path.id` declared with number() was "5" here and 5 in the
 * handler, so comparing it with a number (the id of the authenticated user) never matched. A field
 * with a declared validator is converted the way validation converts it; anything else is unchanged.
 */
function declaredValue(context: Context<any>, request: any, path: string, value: unknown): unknown {
  const segments: string[] = path.replace(/\]/g, '').split(/[.[]/);
  if (segments.length !== 2 || !clientParts.has(segments[0]) || isMissing(value)) {
    return value;
  }
  const definition: any = (context.request as any)?.[segments[0]]?.[segments[1]];
  if (typeof definition?.validation?.handler !== 'function' || definition.isJSON) {
    return value;
  }
  return validatorInput(segments[0], definition, value, request).value;
}

/** The rules of one alternative in order: the error of the first that refuses, or undefined when all pass. */
async function checkRules(
  context: Context<any>,
  request: any,
  rules: AccessControlConfig<any>[],
): Promise<AladoServerError | undefined> {
  for (const item of rules) {
    const {
      inputProperty,
      transformInputProperty,
      statusCode,
      message,
      compareWithProperty,
      expectedValue,
      accessControlHandler,
    } = item;
    let success: boolean = true;

    const rawValue: unknown = getProperty(request, inputProperty);
    // only awaited when a declared validator is async
    let validInput: boolean | Promise<boolean> = isValidRuleInput(context, request, inputProperty, rawValue);
    if (typeof validInput !== 'boolean') {
      validInput = await validInput;
    }
    if (!validInput) {
      return { statusCode, message };
    }
    // transformInputProperty and accessControlHandler get a declared field as the handler of the route
    // will: path.id declared with number() is 5, not "5"
    const typedValue: unknown = declaredValue(context, request, inputProperty, rawValue);
    let providedValue: unknown = typedValue;

    if (typeof transformInputProperty === 'function') {
      providedValue = await transformInputProperty(providedValue);
    }

    if (expectedValue !== undefined) {
      // the text as sent matches too: expectedValue: '5' was the only way to compare such a field
      success =
        sameValue(expectedValue, providedValue) ||
        (typeof transformInputProperty !== 'function' && sameValue(expectedValue, rawValue));
    }

    if (!success) {
      return { statusCode, message };
    }

    if (compareWithProperty) {
      const compareWithValue: unknown = getProperty(request, compareWithProperty);
      // A missing value never grants access: undefined === undefined would let an anonymous
      // request through, and a transform such as String(v) would turn it into "undefined".
      // also compared as the handler will get them (see declaredValue); a value the rule transformed
      // itself is compared as the transform returned it
      const textProvided: unknown = typeof transformInputProperty === 'function' ? providedValue : rawValue;
      const typedCompareWith: unknown = declaredValue(context, request, compareWithProperty, compareWithValue);
      success =
        !isMissing(rawValue) &&
        !isMissing(providedValue) &&
        !isMissing(compareWithValue) &&
        (sameValue(compareWithValue, textProvided) || sameValue(typedCompareWith, providedValue));
    }

    if (!success) {
      return { statusCode, message };
    }

    if (typeof accessControlHandler === 'function') {
      success = await accessControlHandler(providedValue);
    }

    if (!success) {
      return { statusCode, message };
    }
  }
}

/**
 * Checks Context.accessControl: alternatives are tried in the order declared and the first whose
 * rules all pass allows the request (the rest are not run). When none does, the error is the one of
 * the first alternative (its first refusing rule).
 */
export async function accessControlChecker(context: Context<any>, request: any): Promise<AladoServerError | void> {
  let firstError: AladoServerError | undefined;
  for (const rules of accessControlAlternatives(context.accessControl)) {
    const error: AladoServerError | undefined = await checkRules(context, request, rules);
    if (!error) {
      return;
    }
    firstError ??= error;
  }
  return firstError;
}
