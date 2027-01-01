type Json = Record<string, any>;

const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function mapValues(source: Json, map: (value: any) => any): Json {
  return Object.fromEntries(
    Object.entries(source).map(
      ([
        name,
        value,
      ]) => [
        name,
        map(value),
      ],
    ),
  );
}

/**
 * A schema written in the dialect of OpenAPI 3.0 (the one validators and @documentProperty use), as the
 * JSON Schema of 3.1 and later: `nullable` is a type of its own there, an exclusive bound is the number
 * itself, and raw bytes are told by contentMediaType (`format: binary` stays: generators read it, and it
 * has no other meaning). A schema that is in the new dialect already comes back the same.
 */
export function jsonSchema(source: any): any {
  if (!isObject(source)) {
    // additionalProperties: true
    return source;
  }
  const { nullable, ...schema } = source;
  for (const name of [
    'items',
    'additionalProperties',
  ]) {
    if (schema[name] !== undefined) {
      schema[name] = jsonSchema(schema[name]);
    }
  }
  for (const name of [
    'oneOf',
    'anyOf',
    'allOf',
  ]) {
    if (Array.isArray(schema[name])) {
      schema[name] = schema[name].map(jsonSchema);
    }
  }
  if (isObject(schema.properties)) {
    schema.properties = mapValues(schema.properties, jsonSchema);
  }
  if (schema.not !== undefined) {
    // PropertyDefinitionSchema has a list here, which means none of them
    schema.not = Array.isArray(schema.not) ? { anyOf: schema.not.map(jsonSchema) } : jsonSchema(schema.not);
  }
  for (const [
    bound,
    exclusive,
  ] of [
    [
      'minimum',
      'exclusiveMinimum',
    ],
    [
      'maximum',
      'exclusiveMaximum',
    ],
  ]) {
    if (typeof schema[exclusive] === 'boolean') {
      if (schema[exclusive] && schema[bound] !== undefined) {
        schema[exclusive] = schema[bound];
        delete schema[bound];
      } else {
        delete schema[exclusive];
      }
    }
  }
  if (schema.format === 'binary' && schema.contentMediaType === undefined) {
    schema.contentMediaType = 'application/octet-stream';
  }
  if (nullable !== true) {
    return schema;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(null)) {
    schema.enum = [
      ...schema.enum,
      null,
    ];
  }
  if (typeof schema.type === 'string') {
    schema.type = [
      schema.type,
      'null',
    ];
    return schema;
  }
  // without a type null is allowed already, unless the schema is somewhere else
  return schema.$ref || schema.oneOf || schema.anyOf || schema.allOf
    ? {
        anyOf: [
          schema,
          { type: 'null' },
        ],
      }
    : schema;
}

const withSchema = (holder: any): any =>
  isObject(holder) && holder.schema !== undefined ? { ...holder, schema: jsonSchema(holder.schema) } : holder;

// a request body or a response: its media types and, for a response, its headers
function withContent(holder: any): any {
  if (!isObject(holder)) {
    return holder;
  }
  return {
    ...holder,
    ...(isObject(holder.content) ? { content: mapValues(holder.content, withSchema) } : {}),
    ...(isObject(holder.headers) ? { headers: mapValues(holder.headers, withSchema) } : {}),
  };
}

function operation(source: any): any {
  return {
    ...source,
    parameters: (source.parameters ?? []).map(withSchema),
    ...(source.requestBody ? { requestBody: withContent(source.requestBody) } : {}),
    responses: mapValues(source.responses ?? {}, withContent),
  };
}

/**
 * The document as it is served: OpenAPI 3.2.0, the first version whose path items have a `query`
 * operation. 3.0 refuses a document with one, and so do its validators and generators.
 */
export function openApi32(source: any): any {
  const { components } = source;
  return {
    ...source,
    openapi: '3.2.0',
    paths: mapValues(source.paths, (path: Json) => mapValues(path, operation)),
    components: {
      ...components,
      schemas: mapValues(components.schemas, jsonSchema),
      responses: mapValues(components.responses, withContent),
    },
  };
}
