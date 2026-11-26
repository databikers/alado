import { camelCase } from './names';

export type PropertyType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'email'
  | 'uuid'
  | 'objectId'
  | 'url'
  | 'date'
  | 'timestamp'
  | 'enum'
  | 'array';

export type PropertySpec = {
  name: string;
  type: PropertyType;
  required: boolean;
  // the values of an enum
  values: string[];
  // the type of an array's items
  items?: PropertySpec;
  // the type came from the name, not from the spec
  inferred: boolean;
};

const scalarTypes: Set<string> = new Set([
  'string',
  'number',
  'integer',
  'boolean',
  'email',
  'uuid',
  'objectId',
  'url',
  'date',
  'timestamp',
]);

// an ISO 8601 date-time as Date.prototype.toISOString() and MongoDB write it: 2026-11-26T05:46:00.000Z
export const isoDateRegExp: string = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,3})?(Z|[+-]\\d{2}:\\d{2})$';

/** The type a property name suggests when the spec gives none. */
export function inferType(name: string): PropertyType {
  if (/^e?mail$|Email$/.test(name)) {
    return 'email';
  }
  if (/^(timestamp|.+Timestamp)$/.test(name)) {
    return 'timestamp';
  }
  if (/^(date|.+At|.+Date)$/.test(name)) {
    return 'date';
  }
  if (/^(is|has|can|should)[A-Z]/.test(name)) {
    return 'boolean';
  }
  if (/^(url|.+Url)$/.test(name)) {
    return 'url';
  }
  return 'string';
}

function parseType(spec: string, raw: string): Pick<PropertySpec, 'type' | 'values' | 'items'> {
  if (scalarTypes.has(raw)) {
    return { type: raw as PropertyType, values: [] };
  }
  if (raw.startsWith('enum:')) {
    const values: string[] = raw.slice('enum:'.length).split('/').filter(Boolean);
    if (!values.length) {
      throw new Error(`Property "${spec}": list the enum values split by "/" (role:enum:admin/user)`);
    }
    return { type: 'enum', values };
  }
  if (raw.startsWith('array:')) {
    const items: PropertySpec = parseProperty(`item:${raw.slice('array:'.length)}`);
    return { type: 'array', values: [], items: { ...items, required: false } };
  }
  throw new Error(
    `Property "${spec}": unknown type "${raw}" (string, number, integer, boolean, email, uuid, objectId, url, ` +
      'date, timestamp, enum:a/b, array:<type>)',
  );
}

/**
 * One property of `--properties`: `name`, `name:type`, with `!` at the end of the name or of the spec
 * for a required property (`email!`, `age:integer!`). A name without a type gets one from the name
 * (`email` an email, `createdAt` a date, `isActive` a boolean; otherwise a string).
 */
export function parseProperty(spec: string): PropertySpec {
  let rest: string = spec.trim();
  let required: boolean = false;
  if (rest.endsWith('!')) {
    required = true;
    rest = rest.slice(0, -1);
  }
  const colon: number = rest.indexOf(':');
  let rawName: string = colon === -1 ? rest : rest.slice(0, colon);
  if (rawName.endsWith('!')) {
    required = true;
    rawName = rawName.slice(0, -1);
  }
  const name: string = camelCase(rawName);
  if (colon === -1) {
    return { name, type: inferType(name), required, values: [], inferred: true };
  }
  return { name, required, inferred: false, ...parseType(spec, rest.slice(colon + 1)) };
}

/** `--properties`: comma-separated property specs; a name given twice is an error. */
export function parseProperties(value: string | undefined): PropertySpec[] {
  const specs: PropertySpec[] = (value ?? '')
    .split(',')
    .map((item: string) => item.trim())
    .filter(Boolean)
    .map(parseProperty);
  const seen: Set<string> = new Set();
  for (const spec of specs) {
    if (seen.has(spec.name)) {
      throw new Error(`Property "${spec.name}" is given twice`);
    }
    seen.add(spec.name);
  }
  return specs;
}
