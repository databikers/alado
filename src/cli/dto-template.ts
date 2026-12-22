import { PropertySpec, isoDateRegExp } from './properties';

// the validate chain of a type, without .required() and .build()
function chain(spec: PropertySpec): string {
  switch (spec.type) {
    case 'string':
      return 'validate.string()';
    case 'number':
      return 'validate.number()';
    case 'integer':
      return 'validate.number().integer()';
    case 'boolean':
      return 'validate.boolean()';
    case 'email':
      return 'validate.string().email()';
    case 'uuid':
      return 'validate.string().uuid()';
    case 'objectId':
      return 'validate.string().objectId()';
    case 'url':
      return 'validate.string().url()';
    case 'date':
      // the pattern documents the format, isDate() refuses dates that do not exist (2026-02-30)
      return 'validate.string().regex(isoDate).custom(isDate)';
    case 'timestamp':
      return 'validate.number().integer().positive()';
    case 'enum':
      return `validate.string().enum(${spec.values.map((v: string) => `'${v.replace(/'/g, "\\'")}'`).join(', ')})`;
    case 'array':
      return `validate.array().items(${chain(spec.items as PropertySpec)}.build())`;
  }
}

function tsType(spec: PropertySpec): string {
  switch (spec.type) {
    case 'number':
    case 'integer':
    case 'timestamp':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'enum':
      return spec.values.map((v: string) => `'${v.replace(/'/g, "\\'")}'`).join(' | ');
    case 'array':
      return `${tsType(spec.items as PropertySpec)}[]`;
    default:
      return 'string';
  }
}

// the initial value, also the example of the property
function initializer(spec: PropertySpec): string {
  switch (spec.type) {
    case 'number':
    case 'integer':
      return '0';
    case 'boolean':
      return 'false';
    case 'email':
      return "'user@example.com'";
    case 'uuid':
      return "'7ef5ed25-53b1-432f-96ec-8e35d830eb9c'";
    case 'objectId':
      return "'6566f2a1c7d4a8b9e0f1a2b3'";
    case 'url':
      return "'https://example.com'";
    case 'date':
      return 'new Date().toISOString()';
    case 'timestamp':
      return 'Date.now()';
    case 'enum':
      return `'${spec.values[0].replace(/'/g, "\\'")}'`;
    case 'array':
      return '[]';
    default:
      return "''";
  }
}

function usesDate(spec: PropertySpec): boolean {
  return spec.type === 'date' || (spec.type === 'array' && usesDate(spec.items as PropertySpec));
}

/** A property of a DTO: its validator gives the check and the OpenAPI schema. */
export function propertySource(spec: PropertySpec): string {
  const lines: string[] = [
    '  @validateProperty({',
    `    handler: ${chain(spec)}${spec.required ? '.required()' : ''}.build(),`,
    `    error: { statusCode: 400, message: 'Invalid ${spec.name}' },`,
    '  })',
  ];
  if (spec.type === 'date') {
    // a pattern cannot say it is a date-time
    lines.push("  @documentProperty({ schema: { format: 'date-time' } })");
  }
  if (spec.type === 'enum' && spec.values.length === 1) {
    // `kind: 'a' = 'a'` is refused by the project's own lint (prefer-as-const), which the build runs
    lines.push(`  ${spec.name} = ${initializer(spec)} as const;`);
  } else {
    lines.push(`  ${spec.name}: ${tsType(spec)} = ${initializer(spec)};`);
  }
  return lines.join('\n');
}

/** A DTO class file. */
export function dtoSource(className: string, specs: PropertySpec[]): string {
  const parts: string[] = [];
  if (specs.length) {
    const imports: string[] = specs.some((spec: PropertySpec) => spec.type === 'date')
      ? [
          'documentProperty',
          'validate',
          'validateProperty',
        ]
      : [
          'validate',
          'validateProperty',
        ];
    parts.push(`import { ${imports.join(', ')} } from 'alado';`);
  }
  if (specs.some(usesDate)) {
    parts.push(
      [
        '// an ISO 8601 date-time, as new Date().toISOString() and MongoDB write it: 2026-11-26T05:46:00.000Z',
        `const isoDate: RegExp = /${isoDateRegExp}/;`,
        '',
        '// a day that exists: Date.parse() turns 2026-02-30 into March 2',
        'function isDate(value: string): boolean {',
        "  const [year, month, day] = value.slice(0, 10).split('-').map(Number);",
        '  const date: Date = new Date(Date.UTC(year, month - 1, day));',
        '  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && !Number.isNaN(Date.parse(value));',
        '}',
      ].join('\n'),
    );
  }
  const body: string = specs.map(propertySource).join('\n\n');
  parts.push(body ? `export class ${className} {\n${body}\n}` : `export class ${className} {}`);
  return `${parts.join('\n\n')}\n`;
}
