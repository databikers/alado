import { NumericInputType, listInput, numericInput, numericItemsInput } from './numeric-input';
import { isRequiredValidator, requiredInput } from './required-input';
import { ValidatorSchema, schemaOfValidator, validatorSchema } from './validator-schema';
import { rootInput } from './root-input';
import { isXmlElement } from '../../parser/xml-element';

type ValidatorFn = (input: any, root?: any) => boolean | Promise<boolean>;
type SyncValidatorFn = (input: any, root?: any) => boolean;

const ASYNC_RULE_ERROR = 'Validator contains async rules — use .build() instead of .buildSync()';

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return value !== null && typeof value === 'object' && typeof (value as any).then === 'function';
}

function isAsyncFunction(fn: unknown): boolean {
  return typeof fn === 'function' && fn.constructor?.name === 'AsyncFunction';
}

/**
 * A validator from build() is an async function: calling it allocates a promise even when every rule
 * is synchronous. It also carries its rules as a plain function under this key, which answers with
 * a boolean when it can and a promise only when a rule returns one. items() and shape() call that,
 * so a large array costs no promise per item.
 */
const direct: unique symbol = Symbol('alado.validator.direct');

const directCall = (fn: ValidatorFn): ValidatorFn => (fn as any)[direct] ?? fn;

function runRules(rules: ValidatorFn[], input: any, root: any, from: number = 0): boolean | Promise<boolean> {
  for (let i: number = from; i < rules.length; i++) {
    const ok: boolean | Promise<boolean> = rules[i](input, root);
    if (isThenable(ok)) {
      return Promise.resolve(ok).then((result: boolean) => (result ? runRules(rules, input, root, i + 1) : false));
    }
    if (!ok) {
      return false;
    }
  }
  return true;
}

// one item after the other, stopping at the first that fails; a promise only where an item gives one
function everyItem(items: any[], fn: ValidatorFn, from: number = 0): boolean | Promise<boolean> {
  for (let i: number = from; i < items.length; i++) {
    const ok: boolean | Promise<boolean> = fn(items[i]);
    if (isThenable(ok)) {
      return Promise.resolve(ok).then((result: boolean) => (result ? everyItem(items, fn, i + 1) : false));
    }
    if (!ok) {
      return false;
    }
  }
  return true;
}

// Stays synchronous when every result is synchronous, so composed
// validators built with .buildSync() can be nested in shape() / items().
function every(results: Array<boolean | Promise<boolean>>): boolean | Promise<boolean> {
  if (results.some(isThenable)) {
    return Promise.all(results).then((r) => r.every(Boolean));
  }
  return (results as boolean[]).every(Boolean);
}

// dot-separated atoms on both sides of the @: no empty atom (a leading, trailing or doubled dot in the
// local part is not an address), no control character (a NUL or an escape sequence would travel into
// mail headers and logs) and none of the characters RFC 5322 reserves outside quotes: ()<>[]:;\\,".
// An atom cannot contain a dot or an @, so the pattern can only match one way (linear time)
const emailAtom: string = '[^\\s@.()<>\\[\\]:;\\\\,"\\u0000-\\u001f\\u007f]+';
const emailRegExp: RegExp = new RegExp(`^${emailAtom}(?:\\.${emailAtom})*@${emailAtom}(?:\\.${emailAtom})+$`);

// Infinity is not a number a client can mean: JSON has no literal for it, but 1e999 parses to it
const isNumeric = (v: unknown): v is number | bigint =>
  (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'bigint';

// lets the request validation convert a query or path string first (see numeric-input.ts)
function markNumericInput<T extends object>(
  fn: T,
  type: NumericInputType | undefined,
  itemsType?: NumericInputType,
): T {
  if (type) {
    Object.defineProperty(fn, numericInput, { value: type });
  }
  if (itemsType) {
    Object.defineProperty(fn, numericItemsInput, { value: itemsType });
  }
  return fn;
}

// lets the request validation refuse a request without the field (see required-input.ts)
function markRequired<T extends object>(fn: T, required: boolean): T {
  if (required) {
    Object.defineProperty(fn, requiredInput, { value: true });
  }
  return fn;
}

type Bound = { value: number; exclusive: boolean };

// the tighter of two lower bounds (an exclusive bound wins a tie)
function lowerOf(a: Bound | undefined, b: Bound): Bound {
  return !a || b.value > a.value || (b.value === a.value && b.exclusive) ? b : a;
}

// the tighter of two upper bounds (an exclusive bound wins a tie)
function upperOf(a: Bound | undefined, b: Bound): Bound {
  return !a || b.value < a.value || (b.value === a.value && b.exclusive) ? b : a;
}

const isPrimitive = (v: unknown): boolean =>
  v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

// flags that change what a pattern matches cannot be written in an OpenAPI pattern
const isPortablePattern = (pattern: RegExp): boolean => /^[gyud]*$/.test(pattern.flags);

/**
 * The outcome for a missing or empty input, or undefined to run the rules. Only a missing value
 * (undefined) is "not provided": an optional field may be left out, but a null or '' that is sent
 * goes through the rules like any other value, so `age: null` cannot pass number() and `email: ''`
 * cannot pass email(). null is accepted only with nullable(); a required field still refuses ''.
 */
function emptyInput(input: unknown, required: boolean, nullable: boolean): boolean | undefined {
  if (input === undefined) {
    return !required;
  }
  if (input === null) {
    return nullable;
  }
  if (input === '' && required) {
    return false;
  }
  return undefined;
}

class Validator {
  private rules: ValidatorFn[] = [];
  private _required = false;
  private _nullable = false;
  private numericType?: NumericInputType;
  // the conversion items() asks for its items, when its validator has one
  private itemsType?: NumericInputType;
  // what the rules say about a valid value, for the OpenAPI document (see validator-schema.ts)
  private schema: ValidatorSchema = {};
  private lower?: Bound;
  private upper?: Bound;
  private lengthMin?: number;
  private lengthMax?: number;
  private patterns: string[] = [];
  private keyGroups: ValidatorSchema[] = [];
  // a when() or match() rule looks at the siblings of the value
  private usesRoot = false;

  private describe(facts: ValidatorSchema): Validator {
    Object.assign(this.schema, facts);
    return this;
  }

  private add(fn: ValidatorFn): Validator {
    this.rules.push(fn);
    return this;
  }

  //  Modifiers

  required(): Validator {
    this._required = true;
    return this;
  }
  optional(): Validator {
    this._required = false;
    return this;
  }
  // null is accepted as a value (and skips the other rules); without it null fails, optional or not
  nullable(): Validator {
    this._nullable = true;
    this.schema.nullable = true;
    return this;
  }

  //  Type checks

  string(): Validator {
    this.describe({ type: 'string' });
    return this.add((v) => typeof v === 'string');
  }
  number(): Validator {
    this.numericType = this.numericType || 'number';
    if (this.schema.type !== 'integer') {
      this.describe({ type: 'number' });
    }
    return this.add((v) => typeof v === 'number' && Number.isFinite(v));
  }
  bigint(): Validator {
    this.numericType = this.numericType || 'bigint';
    this.describe({ type: 'integer' });
    return this.add((v) => typeof v === 'bigint');
  }
  boolean(): Validator {
    // query, path, header and form values are text: "true" and "false" are converted
    this.numericType = this.numericType || 'boolean';
    this.describe({ type: 'boolean' });
    return this.add((v) => typeof v === 'boolean');
  }
  array(): Validator {
    this.describe({ type: 'array' });
    return this.add((v) => Array.isArray(v));
  }
  object(): Validator {
    this.describe({ type: 'object' });
    return this.add((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
  }

  //  String rules

  min(n: number): Validator {
    this.lower = lowerOf(this.lower, { value: n, exclusive: false });
    return this.add((v) => (typeof v === 'string' || Array.isArray(v) ? v.length >= n : isNumeric(v) ? v >= n : false));
  }
  max(n: number): Validator {
    this.upper = upperOf(this.upper, { value: n, exclusive: false });
    return this.add((v) => (typeof v === 'string' || Array.isArray(v) ? v.length <= n : isNumeric(v) ? v <= n : false));
  }
  length(n: number): Validator {
    this.lengthMin = Math.max(this.lengthMin ?? n, n);
    this.lengthMax = Math.min(this.lengthMax ?? n, n);
    return this.add((v) => (typeof v === 'string' || Array.isArray(v)) && v.length === n);
  }
  regex(pattern: RegExp): Validator {
    // test() on a /g or /y RegExp starts at lastIndex and moves it, so the same valid value would
    // fail every other call; a copy without those flags gives the same answer every time
    const stateless: RegExp = /[gy]/.test(pattern.flags)
      ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''))
      : pattern;
    if (isPortablePattern(pattern)) {
      this.patterns.push(pattern.source);
    }
    return this.add((v) => typeof v === 'string' && stateless.test(v));
  }
  email(): Validator {
    this.describe({ format: 'email' });
    // capped at the RFC 5321 maximum length, so no input can make it expensive
    // and a local part of at most 64 characters (RFC 5321 4.5.3.1.1)
    return this.add((v) => typeof v === 'string' && v.length <= 254 && v.indexOf('@') <= 64 && emailRegExp.test(v));
  }
  uuid(): Validator {
    this.describe({ format: 'uuid' });
    return this.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  }
  trim(): Validator {
    return this.add((v) => typeof v === 'string' && v === v.trim());
  }
  // only http(s) by default: new URL() also accepts javascript:, data:, file:, ... which turn a
  // user-supplied link into stored XSS or a local file reference
  url(
    protocols: string[] = [
      'http',
      'https',
      'ws',
      'wss',
    ],
  ): Validator {
    this.describe({ format: 'uri' });
    const allowed: Set<string> = new Set(protocols.map((p) => `${p.replace(/:$/, '').toLowerCase()}:`));
    return this.add((v) => {
      if (typeof v !== 'string') {
        return false;
      }
      try {
        return allowed.has(new URL(v).protocol);
      } catch {
        return false;
      }
    });
  }
  objectId(): Validator {
    this.patterns.push('^[0-9a-fA-F]{24}$');
    return this.add((v) => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v));
  }

  //  Number rules

  integer(): Validator {
    this.describe({ type: 'integer' });
    return this.add((v) => Number.isInteger(v) || typeof v === 'bigint');
  }
  positive(): Validator {
    this.lower = lowerOf(this.lower, { value: 0, exclusive: true });
    return this.add((v) => isNumeric(v) && v > 0);
  }
  negative(): Validator {
    this.upper = upperOf(this.upper, { value: 0, exclusive: true });
    return this.add((v) => isNumeric(v) && v < 0);
  }

  //  Generic rules

  enum<T>(...given: T[] | [readonly T[]]): Validator {
    // enum(['a', 'b']) as well as enum('a', 'b'): the list as one value would refuse everything
    const values: readonly T[] =
      given.length === 1 && Array.isArray(given[0]) ? (given[0] as readonly T[]) : (given as T[]);
    // a value has to be in every list given; objects and functions cannot be listed in a schema
    if (values.every(isPrimitive)) {
      const known: unknown[] | undefined = this.schema.enum;
      this.schema.enum = known ? known.filter((v: unknown) => values.includes(v as T)) : [...values];
    }
    return this.add((v) => values.includes(v));
  }
  custom(fn: ValidatorFn): Validator {
    return this.add(fn);
  }

  //  Object rules

  /**
   * The object's keys, each checked by its validator. A key the schema does not name refuses the
   * object: a validator cannot remove it, so `{ name, isAdmin: true }` would otherwise pass
   * `shape({ name })` and reach whatever stores the object. `{ allowUnknownKeys: true }` checks the
   * named keys only. The XML parser's own keys ('@ns', '@attrs') do not count as unknown on the elements
   * it built; in any other object (a JSON body) they are keys like any other.
   */
  shape(schema: Record<string, ValidatorFn>, options: { allowUnknownKeys?: boolean } = {}): Validator {
    const allowUnknownKeys: boolean = options.allowUnknownKeys === true;
    const properties: ValidatorSchema = {};
    for (const key of Object.keys(schema)) {
      properties[key] = schemaOfValidator(schema[key]) ?? {};
    }
    const required: string[] = Object.keys(schema).filter((key: string) => isRequiredValidator(schema[key]));
    this.describe({ type: this.schema.type ?? 'object', properties });
    if (required.length) {
      this.schema.required = required;
    }
    if (!allowUnknownKeys) {
      this.schema.additionalProperties = false;
    }
    return this.add((v) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        return false;
      }
      if (!allowUnknownKeys) {
        // '@ns' and '@attrs' are added by the XML body parser to every element: not sent as keys. Only
        // on an element it built: in a JSON body they are keys the client wrote, and letting them
        // through carried { "@attrs": { ... } } past a shape that names no such key
        const parserKeys: boolean = isXmlElement(v);
        for (const key of Object.keys(v)) {
          if (
            !Object.prototype.hasOwnProperty.call(schema, key) &&
            !(parserKeys && (key === '@ns' || key === '@attrs'))
          ) {
            return false;
          }
        }
      }
      return every(
        Object.entries(schema).map(
          ([
            key,
            fn,
          ]) => directCall(fn)(v[key], v),
        ),
      );
    });
  }

  minKeys(n: number): Validator {
    this.describe({ minProperties: n });
    return this.add((v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length >= n);
  }

  maxKeys(n: number): Validator {
    this.describe({ maxProperties: n });
    return this.add((v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= n);
  }

  // At least one of the listed keys must be present and non-empty
  or(...keys: string[]): Validator {
    this.keyGroups.push({ anyOf: keys.map((key: string) => ({ required: [key] })) });
    return this.add((v) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        return false;
      }
      return keys.some((k) => v[k] !== undefined && v[k] !== null && v[k] !== '');
    });
  }

  // Exactly one of the listed keys must be present and non-empty
  xor(...keys: string[]): Validator {
    this.keyGroups.push({ oneOf: keys.map((key: string) => ({ required: [key] })) });
    return this.add((v) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        return false;
      }
      const present = keys.filter((k) => v[k] !== undefined && v[k] !== null && v[k] !== '');
      return present.length === 1;
    });
  }

  //  Cross-property conditional rules

  // when(key, is, then, otherwise?)
  // e.g. when('type', 'email', v => validate.string().email().build()(v.address))
  when(key: string, is: any, then: ValidatorFn, otherwise?: ValidatorFn): Validator {
    this.usesRoot = true;
    return this.add((v, root) => {
      const ctx = root ?? v;
      if (typeof ctx !== 'object' || ctx === null) {
        return true;
      }
      const matches = Array.isArray(is) ? is.includes(ctx[key]) : ctx[key] === is;
      if (matches) return then(v, ctx);
      if (otherwise) return otherwise(v, ctx);
      return true;
    });
  }

  // switch-case style: .match('status', { active: fn, inactive: fn }, fallbackFn?)
  match(key: string, cases: Record<string, ValidatorFn>, fallback?: ValidatorFn): Validator {
    this.usesRoot = true;
    return this.add((v, root) => {
      const ctx = root ?? v;
      if (typeof ctx !== 'object' || ctx === null) {
        return true;
      }
      const caseKey = String(ctx[key]);
      // own keys only: 'constructor', 'toString', ... must not resolve to Object.prototype
      const fn = Object.prototype.hasOwnProperty.call(cases, caseKey) ? cases[caseKey] : fallback;
      if (!fn) {
        return true;
      }
      return fn(v, ctx);
    });
  }

  //  Array rules

  items(fn: ValidatorFn): Validator {
    const item: ValidatorFn = directCall(fn);
    this.itemsType = this.itemsType || (fn as any)?.[numericInput];
    this.describe({ type: this.schema.type ?? 'array', items: schemaOfValidator(fn) ?? {} });
    return this.add((v) => Array.isArray(v) && everyItem(v, item));
  }

  minItems(n: number): Validator {
    this.describe({ minItems: n });
    return this.add((v) => Array.isArray(v) && v.length >= n);
  }
  maxItems(n: number): Validator {
    this.describe({ maxItems: n });
    return this.add((v) => Array.isArray(v) && v.length <= n);
  }
  unique(): Validator {
    this.describe({ uniqueItems: true });
    return this.add((v) => Array.isArray(v) && new Set(v).size === v.length);
  }

  //  Build

  /**
   * The OpenAPI 3.0 schema of the rules. min() and max() bound the length of a string or a list, or a number,
   * depending on the type, so they are resolved here, whatever order the chain was written in.
   */
  private builtSchema(): ValidatorSchema {
    const schema: ValidatorSchema = structuredClone(this.schema);
    const { type } = schema;
    // OpenAPI 3.0.3: a nullable enum accepts null only when the list names it
    if (schema.nullable && schema.enum && !schema.enum.includes(null)) {
      schema.enum.push(null);
    }
    if (type === 'string' || type === 'array') {
      const min: number | undefined =
        this.lower || this.lengthMin !== undefined ? Math.max(this.lower?.value ?? 0, this.lengthMin ?? 0) : undefined;
      const max: number | undefined =
        this.upper || this.lengthMax !== undefined
          ? Math.min(this.upper?.value ?? Infinity, this.lengthMax ?? Infinity)
          : undefined;
      const [
        minKey,
        maxKey,
      ] =
        type === 'string'
          ? [
              'minLength',
              'maxLength',
            ]
          : [
              'minItems',
              'maxItems',
            ];
      if (min !== undefined) {
        schema[minKey] = Math.max(min, schema[minKey] ?? min);
      }
      if (max !== undefined) {
        schema[maxKey] = Math.min(max, schema[maxKey] ?? max);
      }
    } else if (type === 'number' || type === 'integer') {
      if (this.lower) {
        schema.minimum = this.lower.value;
        if (this.lower.exclusive) {
          schema.exclusiveMinimum = true;
        }
      }
      if (this.upper) {
        schema.maximum = this.upper.value;
        if (this.upper.exclusive) {
          schema.exclusiveMaximum = true;
        }
      }
    }
    // OpenAPI has one pattern per schema: the others go to allOf, as do the or() / xor() key groups
    const [
      pattern,
      ...morePatterns
    ] = this.patterns;
    if (pattern !== undefined) {
      schema.pattern = pattern;
    }
    const allOf: ValidatorSchema[] = [
      ...morePatterns.map((p: string) => ({ pattern: p })),
      ...this.keyGroups,
    ];
    if (allOf.length) {
      schema.allOf = allOf;
    }
    return schema;
  }

  private markSchema<T extends object>(fn: T): T {
    Object.defineProperty(fn, validatorSchema, { value: this.builtSchema() });
    if (this.schema.type === 'array') {
      Object.defineProperty(fn, listInput, { value: true });
    }
    if (this.usesRoot) {
      Object.defineProperty(fn, rootInput, { value: true });
    }
    return fn;
  }

  build(): (input: any, root?: any) => Promise<boolean> {
    const rules = [...this.rules];
    const required = this._required;
    const nullable = this._nullable;
    const run = (input: any, root?: any): boolean | Promise<boolean> => {
      const settled: boolean | undefined = emptyInput(input, required, nullable);
      return settled !== undefined ? settled : runRules(rules, input, root);
    };
    const built = async (input: any, root?: any): Promise<boolean> => run(input, root);
    Object.defineProperty(built, direct, { value: run });
    return this.markSchema(markRequired(markNumericInput(built, this.numericType, this.itemsType), required));
  }

  // Same semantics as build(), but returns a plain boolean. Throws if any rule
  // is async: eagerly for async functions passed to custom()/when()/match(),
  // and at call time for any rule that returns a Promise.
  buildSync(): SyncValidatorFn {
    const rules = [...this.rules];
    const required = this._required;
    if (rules.some(isAsyncFunction)) {
      throw new Error(ASYNC_RULE_ERROR);
    }
    const nullable = this._nullable;
    const built: SyncValidatorFn = (input: any, root?: any): boolean => {
      const settled: boolean | undefined = emptyInput(input, required, nullable);
      if (settled !== undefined) {
        return settled;
      }
      for (const rule of rules) {
        const ok = rule(input, root);
        if (isThenable(ok)) {
          // avoid an unhandled rejection from the promise we are discarding
          Promise.resolve(ok).catch((): undefined => undefined);
          throw new Error(ASYNC_RULE_ERROR);
        }
        if (!ok) {
          return false;
        }
      }
      return true;
    };
    return this.markSchema(markRequired(markNumericInput(built, this.numericType, this.itemsType), required));
  }
}

//  Entry point

export const validate = {
  string: () => new Validator().string(),
  number: () => new Validator().number(),
  bigint: () => new Validator().bigint(),
  boolean: () => new Validator().boolean(),
  array: () => new Validator().array(),
  object: () => new Validator().object(),
  custom: (fn: ValidatorFn) => new Validator().custom(fn),
};
