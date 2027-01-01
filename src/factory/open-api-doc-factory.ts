import { Context, PropertyDefinition, RequestAuthentication, Response } from '@dto';
import { ParsingOptions } from '@options';
import {
  accessControlRules,
  authAlternatives,
  docObjectSetter,
  fieldSchema,
  isOpenApiDocObject,
  isStructured,
  jsonValue,
  propertySchema,
  wholeBody,
  WholeBody,
} from '@helper';

// statuses that never carry content (RFC 9110 15.3.5, 15.4.5)
const noContentStatuses: Set<number> = new Set([
  204,
  304,
]);

// "/users/{id}/avatar" -> "UsersByIdAvatar"
function pascalPath(route: string): string {
  return route
    .split('/')
    .filter(Boolean)
    .map((segment: string) => {
      const param: RegExpExecArray | null = /^\{(.+)\}$/.exec(segment);
      const words: string = (param ? `by-${param[1]}` : segment)
        .split(/[^a-zA-Z0-9]+/)
        .filter(Boolean)
        .map((word: string) => word.charAt(0).toUpperCase() + word.slice(1))
        .join('');
      return words;
    })
    .join('');
}

/**
 * The component name of a route's response schema. A response that names its `entity` shares that
 * schema with every route naming the same entity; otherwise the name is the route's own
 * ("GetUsersById200"), so two routes never overwrite each other's schema (a shared title such as
 * "OK" or a missing one used to put every such response under one name).
 */
// which route owns each generated schema name, per document
const generatedNames: WeakMap<object, Map<string, string>> = new WeakMap();

function responseSchemaName(
  openApiDocObject: object,
  openApiMethod: string,
  openApiRoute: string,
  statusCode: number,
  entity?: string,
): string {
  if (entity) {
    // OpenAPI component names allow letters, digits, '.', '-' and '_' only ("User Profile" -> "User_Profile")
    return entity.replace(/[^a-zA-Z0-9.\-_]/g, '_');
  }
  // routes that differ only in punctuation or a param ("/users/{id}", "/users/by-id", "/user_list",
  // "/user-list") build the same name: the later one gets a suffix instead of replacing the first
  let owners: Map<string, string> | undefined = generatedNames.get(openApiDocObject);
  if (!owners) {
    owners = new Map();
    generatedNames.set(openApiDocObject, owners);
  }
  const owner: string = `${openApiMethod} ${openApiRoute} ${statusCode}`;
  const base: string = `${openApiMethod.charAt(0).toUpperCase()}${openApiMethod.slice(1).toLowerCase()}${pascalPath(openApiRoute)}${statusCode}`;
  let name: string = base;
  for (let n: number = 2; owners.has(name) && owners.get(name) !== owner; n++) {
    name = `${base}_${n}`;
  }
  owners.set(name, owner);
  return name;
}

// `body: []`, the usual example of a list, says nothing about its items
const isEmptySchema = (schema: any): boolean =>
  schema?.type === 'object' && Object.keys(schema).length === 2 && Object.keys(schema.properties ?? {}).length === 0;

const schemaToKeep = (known: any, schema: any): any => (known !== undefined && isEmptySchema(schema) ? known : schema);

/**
 * Routes that name the same entity share its schema. One that describes something else under that name
 * (or under "Error", the schema of every error response) replaced it for all of them: it gets a suffix,
 * User_2, as generated names do.
 */
function entitySchemaName(schemas: Record<string, any>, entity: string, schema: any): string {
  const text: string = JSON.stringify(schema, jsonValue);
  let name: string = entity;
  for (let n: number = 2; schemas[name] !== undefined; n++) {
    if (isEmptySchema(schema) || isEmptySchema(schemas[name]) || JSON.stringify(schemas[name], jsonValue) === text) {
      break;
    }
    name = `${entity}_${n}`;
  }
  return name;
}

const EVENT_STREAM: string = 'text/event-stream';

/** One server-sent event (OpenAPI 3.2, Server-Sent Event Streams); `data` is the schema of the JSON it holds. */
function eventSchema(data: object | undefined): object {
  return {
    type: 'object',
    properties: {
      data: data ? { type: 'string', contentMediaType: 'application/json', contentSchema: data } : { type: 'string' },
      event: { type: 'string' },
      id: { type: 'string' },
      retry: { type: 'integer', minimum: 0 },
    },
    required: ['data'],
  };
}

function documentResponse(openApiMethod: string, openApiRoute: string, declared: Response<any>, openApiDocObject: any) {
  const { statusCode, headers, body, description, title, entity } = declared;
  const declaredType: string | undefined = headers
    ? Object.entries(headers as Record<string, string>).find(([name]) => name.toLowerCase() === 'content-type')?.[1]
    : undefined;
  // OpenAPI requires a description; the title, or the status, stands in for a missing one
  const response: any = { description: description || title || `${statusCode} response` };
  if (!noContentStatuses.has(statusCode) && (body || declaredType)) {
    // an object body without a Content-Type is sent as JSON
    const contentType: string = declaredType || 'application/json';
    const mediaType: string = contentType.split(';')[0].trim().toLowerCase();
    if (body) {
      const sample: any = Array.isArray(body) ? body[0] : body;
      let schema: any;
      if (isStructured(mediaType)) {
        if (isOpenApiDocObject(sample)) {
          // written by hand, as it may be in any field of an example
          schema = sample;
        } else {
          schema = { properties: {}, type: 'object' };
          docObjectSetter(sample, schema);
        }
      } else if (mediaType === EVENT_STREAM && sample !== null && typeof sample === 'object') {
        // the JSON in the data of each event
        schema = isOpenApiDocObject(sample) ? sample : { properties: {}, type: 'object' };
        if (schema !== sample) {
          docObjectSetter(sample, schema);
        }
      } else {
        schema = { example: '' };
      }
      const given: string = responseSchemaName(openApiDocObject, openApiMethod, openApiRoute, statusCode, entity);
      const name: string = entity ? entitySchemaName(openApiDocObject.components.schemas, given, schema) : given;
      openApiDocObject.components.schemas[name] = schemaToKeep(openApiDocObject.components.schemas[name], schema);
      const ref: any = { $ref: `#/components/schemas/${name}` };
      const described: boolean = sample !== null && typeof sample === 'object';
      response.content = {
        [contentType]:
          mediaType === EVENT_STREAM
            ? { itemSchema: eventSchema(described ? ref : undefined) }
            : {
                schema: Array.isArray(body) ? { type: 'array', items: ref } : ref,
              },
      };
    } else {
      response.content = { [contentType]: { example: '' } };
    }
  }
  openApiDocObject.paths[openApiRoute][openApiMethod].responses = { [statusCode]: response };
}

/**
 * The security scheme of an auth input, registered on first use; undefined when OpenAPI cannot
 * describe it. An apiKey lives in a header, the query or a cookie: a credential read from the body
 * or the path is documented by that field alone, not as a security scheme.
 */
function securityScheme(openApiDocObject: any, inputProperty: string): string | undefined {
  const [
    where,
    what,
  ] = inputProperty.split('.');
  const location: string | undefined = ({ headers: 'header', query: 'query' } as Record<string, string>)[
    where.toLowerCase()
  ];
  if (!location) {
    return undefined;
  }
  const name: string = where.toLowerCase() + what.charAt(0).toUpperCase() + what.slice(1);
  if (!openApiDocObject.components.securitySchemes[name]) {
    openApiDocObject.components.securitySchemes[name] = {
      type: 'apiKey',
      in: location,
      name: location === 'header' ? what.toLowerCase() : what,
    };
  }
  return name;
}

// per document: operationId -> the operation ("get /items") that has it
const operationIds: WeakMap<object, Map<string, string>> = new WeakMap();

/**
 * An operationId must be unique in a document (OpenAPI 3.0, Operation Object): two operations with
 * the same one made it invalid, and client generators fail on it or drop one of them. A repeated one
 * gets a suffix, as repeated schema names do: list, list_2, ...
 */
function uniqueOperationId(openApiDocObject: object, operationId: string, owner: string): string {
  let owners: Map<string, string> | undefined = operationIds.get(openApiDocObject);
  if (!owners) {
    owners = new Map();
    operationIds.set(openApiDocObject, owners);
  }
  let id: string = operationId;
  for (let n: number = 2; owners.has(id) && owners.get(id) !== owner; n++) {
    id = `${operationId}_${n}`;
  }
  owners.set(id, owner);
  return id;
}

// one file, or a list of them where the server accepts several and gives them as an array
function fileSchema({ repeatedFiles, maxFilesPerField = 1 }: ParsingOptions): any {
  const file: any = { type: 'string', format: 'binary' };
  if (repeatedFiles !== 'array' || maxFilesPerField === 1) {
    return file;
  }
  return { type: 'array', items: file, ...(maxFilesPerField ? { maxItems: maxFilesPerField } : {}) };
}

export function openApiDocFactory(
  openApiMethod: string,
  openApiRoute: string,
  context: Context<any>,
  openApiDocObject: any,
  // ParsingOptions of the server: whether a file field may hold several files
  parsing: ParsingOptions = {},
) {
  // Docs part
  openApiDocObject.paths[openApiRoute] = openApiDocObject.paths[openApiRoute] || {};
  // both are optional in a Context (the router fills in `request` only after this runs)
  const openApiDoc = context.options?.openApiDoc;
  openApiDocObject.paths[openApiRoute][openApiMethod] = { ...openApiDoc, parameters: [] };
  if (typeof openApiDoc?.operationId === 'string') {
    openApiDocObject.paths[openApiRoute][openApiMethod].operationId = uniqueOperationId(
      openApiDocObject,
      openApiDoc.operationId,
      `${openApiMethod} ${openApiRoute}`,
    );
  }
  const { title } = context;
  const alternatives: RequestAuthentication[][] = authAlternatives(context.auth);
  if (alternatives.length) {
    // every alternative needs no credentials: a request without any is let through
    const anonymous: boolean = alternatives.every((alternative) =>
      alternative.every((strategy) => strategy.required === false),
    );
    // OpenAPI `security` has the same shape: a list of alternatives, each naming the schemes it needs
    const security: Record<string, string[]>[] = [];
    for (const alternative of alternatives) {
      const requirement: Record<string, string[]> = {};
      for (const strategy of alternative) {
        // a strategy that never refuses is not a requirement, unless the whole alternative is optional
        if (!anonymous && strategy.required === false) {
          continue;
        }
        const scheme: string | undefined = securityScheme(openApiDocObject, strategy.inputProperty);
        if (scheme) {
          requirement[scheme] = [];
        }
      }
      const names: string = Object.keys(requirement).sort().join(' ');
      if (names && !security.some((known) => Object.keys(known).sort().join(' ') === names)) {
        security.push(requirement);
      }
    }
    if (security.length) {
      // optional auth: the empty requirement lets a request without the credential through
      openApiDocObject.paths[openApiRoute][openApiMethod].security = anonymous
        ? [
            ...security,
            {},
          ]
        : security;
    }
  }
  const { headers, path, query, files } = context.request || {};
  const whole: WholeBody | undefined = wholeBody(context);
  // the router has taken body: String and body: Buffer out of it
  const body = whole ? undefined : (context.request?.body as Record<string, PropertyDefinition> | undefined);
  if (whole) {
    openApiDocObject.paths[openApiRoute][openApiMethod].requestBody = {
      content:
        whole === 'text'
          ? { 'text/plain': { schema: { type: 'string' } } }
          : { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
    };
  }
  if (headers) {
    for (const header in headers) {
      openApiDocObject.paths[openApiRoute][openApiMethod].parameters.push({
        in: 'header',
        name: header,
        required: headers[header].validation.required || false,
        schema: fieldSchema(headers[header]),
        description: headers[header].openApiDoc?.description,
        example: headers[header].openApiDoc?.example,
      });
    }
  }
  // OpenAPI 3: every {param} of the path has to be declared, with required: true
  for (const [
    ,
    param,
  ] of openApiRoute.matchAll(/\{([^}]+)\}/g)) {
    const definition = path?.[param];
    const schema: any = fieldSchema(definition);
    openApiDocObject.paths[openApiRoute][openApiMethod].parameters.push({
      in: 'path',
      name: param,
      required: true,
      schema: Object.keys(schema).length ? schema : { type: 'string' },
      description: definition?.openApiDoc?.description,
      example: definition?.openApiDoc?.example,
    });
  }
  if (query) {
    for (const param in query) {
      openApiDocObject.paths[openApiRoute][openApiMethod].parameters.push({
        in: 'query',
        name: param,
        required: query[param].validation?.required || false,
        schema: fieldSchema(query[param]),
        description: query[param].openApiDoc?.description,
        example: query[param].openApiDoc?.example,
      });
    }
  }
  if (files && Object.keys(files).length) {
    const uploadObject: any = {
      content: {
        'multipart/form-data': {
          schema: {
            type: 'object',
            properties: {},
          },
        },
      },
    };
    for (const param in files) {
      uploadObject.content['multipart/form-data'].schema.properties[param] = fileSchema(parsing);
    }
    if (body) {
      for (const prop in body) {
        uploadObject.content['multipart/form-data'].schema.properties[prop] = propertySchema(body[prop]);
      }
    }
    const required: string[] = [
      ...Object.keys(files).filter((name: string) => files[name].required),
      ...Object.keys(body || {}).filter((name: string) => body?.[name]?.validation?.required),
    ];
    if (required.length) {
      uploadObject.required = true;
      uploadObject.content['multipart/form-data'].schema.required = required;
    }
    openApiDocObject.paths[openApiRoute][openApiMethod].requestBody = uploadObject;
  }
  if (body && (!files || !Object.keys(files).length)) {
    const contentType: string = 'application/json';
    // openApiDocObject.paths[openApiRoute][openApiMethod].consumes = ['application/json', 'form-data', 'x-www-form-urlencoded'];
    const bodyObject: any = {
      content: {
        [contentType]: {
          schema: {
            type: 'object',
            properties: {},
          },
        },
      },
    };
    for (const prop in body) {
      bodyObject.content[contentType].schema.properties[prop] = propertySchema(body[prop]);
    }
    const required: string[] = Object.keys(body).filter((name: string) => body[name]?.validation?.required);
    if (required.length) {
      bodyObject.required = true;
      bodyObject.content[contentType].schema.required = required;
    }
    openApiDocObject.paths[openApiRoute][openApiMethod].requestBody = bodyObject;
  }
  if (context.response) {
    documentResponse(openApiMethod, openApiRoute, context.response, openApiDocObject);
  } else {
    // an operation has to have a response (OpenAPI, Responses Object): "default" stands for any status
    openApiDocObject.paths[openApiRoute][openApiMethod].responses = { default: { description: 'Not documented' } };
  }
  documentErrors(openApiDocObject.paths[openApiRoute][openApiMethod], errorsOf(context));
}

type DocumentedError = { statusCode: number; message: string };

/**
 * The error answers alado itself gives for a route, from its declarations: the configured error of
 * every auth strategy that can refuse a request, of every access-control rule, and of every validated
 * field and file. Without them
 * a generated client only knew the declared success response.
 */
function errorsOf(context: Context<any>): DocumentedError[] {
  const errors: DocumentedError[] = [];
  for (const alternative of authAlternatives(context.auth)) {
    for (const strategy of alternative) {
      if (strategy.required !== false && strategy.error) {
        errors.push(strategy.error);
      }
    }
  }
  for (const { statusCode, message } of accessControlRules(context.accessControl)) {
    errors.push({ statusCode, message });
  }
  const { headers, query, path, body, files } = context.request || {};
  for (const part of [
    headers,
    query,
    path,
    body,
  ]) {
    for (const name in part) {
      const error: DocumentedError | undefined = (part as Record<string, any>)[name]?.validation?.error;
      if (error) {
        errors.push(error);
      }
    }
  }
  for (const name in files) {
    const file: Record<string, any> = (files as Record<string, any>)[name] || {};
    for (const [
      declared,
      error,
    ] of [
      [
        file.required,
        file.requiredError,
      ],
      [
        file.maxSize,
        file.maxSizeError,
      ],
      [
        file.mimetypes,
        file.mimetypeError,
      ],
    ]) {
      if (declared && error) {
        errors.push(error);
      }
    }
  }
  return errors;
}

/**
 * Adds an error response per status (its messages as the description, the shared Error schema as the
 * body). A status the route documents itself keeps its own response.
 */
function documentErrors(operation: any, errors: DocumentedError[]): void {
  const byStatus: Map<string, Set<string>> = new Map();
  for (const { statusCode, message } of errors) {
    if (typeof statusCode !== 'number' || statusCode < 400 || statusCode > 599) {
      continue;
    }
    const status: string = String(statusCode);
    const messages: Set<string> = byStatus.get(status) ?? new Set<string>();
    if (typeof message === 'string' && message) {
      messages.add(message);
    }
    byStatus.set(status, messages);
  }
  if (!byStatus.size) {
    return;
  }
  operation.responses = operation.responses || {};
  for (const [
    status,
    messages,
  ] of byStatus) {
    if (operation.responses[status] !== undefined) {
      continue;
    }
    operation.responses[status] = {
      description: [...messages].join('; ') || `${status} response`,
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
    };
  }
}
