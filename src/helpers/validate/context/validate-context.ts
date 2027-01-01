import { inputPropertyRegexp, outputPropertyRegexp } from '@const';
import {
  AladoServerError,
  Context,
  FilePropertyDefinition,
  PropertyDefinition,
  PropertyDocumentation,
  RequestAuthentication,
  Response,
} from '@dto';
import { authAlternatives } from '../../service/auth-alternatives';

function validateError(path: string, error: AladoServerError, errorName?: string) {
  if (!error) {
    throw new Error(`${path}.${errorName || 'error'} is required property"`);
  }
  if (typeof error.statusCode !== 'number' || error.statusCode <= 100 || error.statusCode >= 600) {
    throw new Error(`${path}.${errorName || 'error'}.statusCode should be a valid http response status code"`);
  }
  if (!error.message || typeof error.message !== 'string') {
    throw new Error(`${path}.${errorName || 'error'}.message should be a non-empty string"`);
  }
}

function validateContextAuth(auth: RequestAuthentication) {
  const { inputProperty, outputProperty, handler, required, error } = auth;

  if (!inputProperty) {
    throw new Error(`RequestAuthentication.inputProperty is required property`);
  }

  if (!inputPropertyRegexp.test(inputProperty)) {
    throw new Error(
      `RequestAuthentication.inputProperty should point to the nested property of headers|path|query|body`,
    );
  }

  if (!outputProperty) {
    throw new Error(`RequestAuthentication.outputProperty is required property `);
  }

  if (!outputPropertyRegexp.test(outputProperty)) {
    throw new Error(`RequestAuthentication.outputProperty should point to the auth or one of its nested properties`);
  }

  if (!handler) {
    throw new Error(`RequestAuthentication.handler is required property"`);
  }

  if (typeof handler !== 'function') {
    throw new Error(`RequestAuthentication.handler should be a function"`);
  }

  if (required !== undefined && typeof required !== 'boolean') {
    throw new Error(`RequestAuthentication.required should be a boolean`);
  }

  validateError('RequestAuthentication', error);
}

/**
 * Context.auth: one strategy, or a non-empty list of alternatives, each a strategy or a non-empty
 * group of different strategies (no group inside a group). Alternatives that need no credentials
 * (every strategy `required: false`) always pass, so they cannot be mixed with ones that do: the
 * latter would never refuse anything.
 */
function validateAuth(auth: unknown) {
  if (!Array.isArray(auth)) {
    validateContextAuth(auth as RequestAuthentication);
    return;
  }
  if (!auth.length) {
    throw new Error(`Context.auth should list at least one RequestAuthentication`);
  }
  auth.forEach((alternative: unknown, i: number) => {
    if (!Array.isArray(alternative)) {
      validateContextAuth(alternative as RequestAuthentication);
      return;
    }
    if (!alternative.length) {
      throw new Error(`Context.auth[${i}] should list at least one RequestAuthentication`);
    }
    for (const strategy of alternative) {
      if (Array.isArray(strategy)) {
        throw new Error(`Context.auth[${i}] holds a group inside a group: a group is a list of RequestAuthentication`);
      }
      validateContextAuth(strategy);
    }
    if (new Set(alternative).size !== alternative.length) {
      throw new Error(`Context.auth[${i}] lists the same RequestAuthentication twice`);
    }
  });
  const anonymous: number = authAlternatives(auth as RequestAuthentication[]).filter((alternative) =>
    alternative.every((strategy) => strategy.required === false),
  ).length;
  if (anonymous && anonymous !== auth.length) {
    throw new Error(
      `Context.auth mixes alternatives that need credentials with ones that need none (every strategy required: false): the first kind would never refuse a request`,
    );
  }
}

// request properties a rule may read (the first segment of its path)
const accessControlSources: Set<string> = new Set([
  'headers',
  'query',
  'path',
  'body',
  'rawBody',
  'files',
  'auth',
  'ip',
  'origin',
  'method',
  'url',
]);
const accessControlKeys: Set<string> = new Set([
  'inputProperty',
  'transformInputProperty',
  'compareWithProperty',
  'expectedValue',
  'accessControlHandler',
  'statusCode',
  'message',
]);

function validateAccessControlPath(name: string, path: unknown) {
  if (typeof path !== 'string' || !path) {
    throw new Error(`${name} should be a non-empty string`);
  }
  const source: string = path.split(/[.[]/)[0];
  if (!accessControlSources.has(source)) {
    throw new Error(
      `${name} "${path}" should start with one of ${[...accessControlSources].join(', ')} (got "${source}")`,
    );
  }
}

/**
 * A rule that is misspelled or checks nothing would let every request through, so rules are checked
 * when the route is registered: known keys only, a readable input, an error to answer with, and at
 * least one check (expectedValue, compareWithProperty or accessControlHandler).
 */
function validateAccessControlRule(rule: any, name: string) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    throw new Error(`${name} should be an object`);
  }
  for (const key in rule) {
    if (!accessControlKeys.has(key)) {
      throw new Error(`${name}.${key} is not a rule property (known: ${[...accessControlKeys].join(', ')})`);
    }
  }
  validateAccessControlPath(`${name}.inputProperty`, rule.inputProperty);
  if (rule.compareWithProperty !== undefined) {
    validateAccessControlPath(`${name}.compareWithProperty`, rule.compareWithProperty);
  }
  for (const fn of [
    'transformInputProperty',
    'accessControlHandler',
  ]) {
    if (rule[fn] !== undefined && typeof rule[fn] !== 'function') {
      throw new Error(`${name}.${fn} should be a function`);
    }
  }
  if (
    rule.expectedValue === undefined &&
    rule.compareWithProperty === undefined &&
    rule.accessControlHandler === undefined
  ) {
    throw new Error(
      `${name} checks nothing: set expectedValue, compareWithProperty or accessControlHandler (it would allow every request)`,
    );
  }
  validateError(name, { statusCode: rule.statusCode, message: rule.message }, 'statusCode/message');
}

/**
 * Context.accessControl: a list of rules that must all pass, or `{ anyOf }`, a non-empty list of
 * alternatives, each a rule or a non-empty group of rules (no group inside a group). An empty group
 * would allow every request.
 */
function validateAccessControl(accessControl: unknown) {
  if (Array.isArray(accessControl)) {
    // the same as an empty group in anyOf, which was refused already
    if (!accessControl.length) {
      throw new Error(
        `Context.accessControl is an empty list of rules: it would allow every request. Leave it out for a route without rules`,
      );
    }
    accessControl.forEach((rule: any, i: number) => validateAccessControlRule(rule, `Context.accessControl[${i}]`));
    return;
  }
  const anyOf: unknown = (accessControl as any)?.anyOf;
  if (
    !accessControl ||
    typeof accessControl !== 'object' ||
    !Array.isArray(anyOf) ||
    Object.keys(accessControl).some((key: string) => key !== 'anyOf')
  ) {
    throw new Error(
      `Context.accessControl should be an array of rules (all must pass) or { anyOf: [...] } (any alternative is enough)`,
    );
  }
  if (!anyOf.length) {
    throw new Error(`Context.accessControl.anyOf should list at least one alternative`);
  }
  anyOf.forEach((alternative: unknown, i: number) => {
    const name: string = `Context.accessControl.anyOf[${i}]`;
    if (!Array.isArray(alternative)) {
      validateAccessControlRule(alternative, name);
      return;
    }
    if (!alternative.length) {
      throw new Error(`${name} is an empty group of rules: it would allow every request`);
    }
    alternative.forEach((rule: any, j: number) => validateAccessControlRule(rule, `${name}[${j}]`));
  });
}

export function validateContextOptions(context: Context<any>, useApiDoc?: boolean) {
  if (context.options) {
    if (typeof context.options !== 'object') {
      throw new Error(`Context.options should be an object`);
    }
    // optional, as its type says: left out, unknown fields are stripped as with false
    if (context.options.allowUnknownFields !== undefined && typeof context.options.allowUnknownFields !== 'boolean') {
      throw new Error(`Context.options.allowUnknownFields should be a boolean`);
    }
    if (context.options.rawBody !== undefined && typeof context.options.rawBody !== 'boolean') {
      throw new Error(`Context.options.rawBody should be a boolean`);
    }
    const { maxBodySizeBytes } = context.options;
    if (
      maxBodySizeBytes !== undefined &&
      (typeof maxBodySizeBytes !== 'number' || !Number.isFinite(maxBodySizeBytes) || maxBodySizeBytes < 0)
    ) {
      throw new Error(`Context.options.maxBodySizeBytes should be a number from 0, 0 for no limit`);
    }
    if (maxBodySizeBytes !== undefined && !Number.isInteger(maxBodySizeBytes)) {
      throw new Error(`Context.options.maxBodySizeBytes should be a whole number of bytes`);
    }
    if (useApiDoc && !context?.options?.isHidden) {
      if (typeof context.options.openApiDoc !== 'object' && context.options?.openApiDoc) {
        throw new Error(`Context.options.openApiDoc should be an object`);
      } else if (typeof context.options?.openApiDoc === 'object' && context.options?.openApiDoc) {
        if (typeof context.options?.openApiDoc?.operationId !== 'string') {
          throw new Error(`Context.options.openApiDoc.operationId should be unique string`);
        }
        if (typeof context.options?.openApiDoc?.description !== 'string') {
          throw new Error(`Context.options.openApiDoc.description should be a string`);
        }
        if (context.options?.openApiDoc?.tags && !Array.isArray(context.options?.openApiDoc?.tags)) {
          throw new Error(`Context.options.openApiDoc.tags should be an array of strings`);
        }
      }
    }
  }
}

const contextKeys: readonly string[] = [
  'title',
  'auth',
  'accessControl',
  'hooks',
  'rateLimit',
  'options',
  'request',
  'response',
];

export function validateContext(context: Context<any>, useApiDoc?: boolean, route: string = 'the route') {
  if (!context || typeof context !== 'object') {
    throw new Error(`Context should be an object`);
  }
  // a name that is not a property was ignored: `acessControl` or `Auth` registered the route without
  // its rules, open to every request, and nothing said so
  for (const key of Object.keys(context)) {
    if (!contextKeys.includes(key)) {
      throw new Error(`Context.${key} is not a property of a route context: use ${contextKeys.join(', ')}`);
    }
  }
  if (!context.title) {
    throw new Error(`Context.title is required property`);
  }
  if (typeof context.title !== 'string') {
    throw new Error(`Context.title should be a string`);
  }
  validateContextOptions(context, useApiDoc);
  if (context.auth) {
    validateAuth(context.auth);
  }
  if (context.accessControl !== undefined && context.accessControl !== null) {
    validateAccessControl(context.accessControl);
  }
  if (context.request) {
    const { headers, path, query, body, auth, files } = context.request;
    for (const [
      part,
      obj,
    ] of Object.entries({ headers, path, query, body, auth })) {
      if (obj) {
        for (const prop in obj) {
          validatePropertyDefinition((obj as Record<string, PropertyDefinition>)[prop], `${part}.${prop}`);
        }
      }
    }
    if (files) {
      for (const prop in files) {
        validateFilePropertyDefinition(files[prop]);
      }
    }
  }

  // left out, the route is documented without a response and answers as any other
  if (context.response !== undefined) {
    validateContextResponse(context.response, route);
  }
}

function validatePropertyDefinitionDoc(doc: PropertyDocumentation) {
  // optional: the field's validator describes the schema, these keys are put on top of it
  if (doc.schema === undefined) {
    return;
  }
  if (!doc.schema || typeof doc.schema !== 'object') {
    throw new Error(`propertyDefinition.openApiDoc.schema should be an object"`);
  }
  // todo: move to const
  for (const key in doc.schema) {
    if (
      ![
        'type',
        '$ref',
        'format',
        'default',
        'nullable',
        'readOnly',
        'writeOnly',
        'deprecated',
        'properties',
        'enum',
        'oneOf',
        'anyOf',
        'allOf',
        'not',
        'additionalProperties',
        'minProperties',
        'maxProperties',
        'minimum',
        'maximum',
        'exclusiveMinimum',
        'exclusiveMaximum',
        'multipleOf',
        'minLength',
        'maxLength',
        'pattern',
        'items',
        'minItems',
        'maxItems',
        'uniqueItems',
      ].includes(key)
    ) {
      throw new Error(
        `propertyDefinition.openApiDoc.schema[property] - property should be one of ($ref, type, enum, items)"`,
      );
    }
  }
}

function validatePropertyDefinition(propertyDefinition: PropertyDefinition, name: string) {
  if (!propertyDefinition || typeof propertyDefinition !== 'object') {
    throw new Error(`Request field ${name}: the definition should be an object with a validation`);
  }
  if (propertyDefinition.isJSON !== undefined && typeof propertyDefinition.isJSON !== 'boolean') {
    throw new Error(`PropertyDefinition.isJSON should be a boolean`);
  }
  // a field documented (@documentProperty) or transformed but never given a validator
  if (!propertyDefinition.validation || typeof propertyDefinition.validation !== 'object') {
    throw new Error(
      `Request field ${name} has no validator: add @validateProperty (or validation: { required, handler, error }), ` +
        `every declared field is checked`,
    );
  }
  const { handler, error, required } = propertyDefinition.validation;
  if (!handler) {
    throw new Error(`Request field ${name}: PropertyDefinition.validation.handler is required property`);
  }
  if (typeof handler !== 'function') {
    throw new Error(`PropertyDefinition.validation.handler should be a function"`);
  }
  if (required !== undefined && typeof required !== 'boolean') {
    throw new Error(`PropertyDefinition.validation.required should be a boolean`);
  }
  validateError('PropertyDefinition.validate', error);

  if (propertyDefinition.transform && typeof propertyDefinition.transform !== 'function') {
    throw new Error(`PropertyDefinition.transform should be a function"`);
  }
  if (propertyDefinition.openApiDoc) {
    validatePropertyDefinitionDoc(propertyDefinition.openApiDoc);
  }
}

// type/subtype (RFC 6838 4.2)
const mediaTypeRegExp: RegExp = /^[a-z0-9][\w!#$&^.+-]*\/[a-z0-9][\w!#$&^.+-]*$/i;

function validateFilePropertyDefinition(filePropertyDefinition: FilePropertyDefinition) {
  const { required, mimetypes, maxSize, mimetypeError, maxSizeError, requiredError, verifyContent } =
    filePropertyDefinition;

  if (required !== undefined && typeof required !== 'boolean') {
    throw new Error(`FilePropertyDefinition.required should be a boolean`);
  }

  if (!Array.isArray(mimetypes) || mimetypes.some((item) => !item || typeof item !== 'string')) {
    throw new Error(`FilePropertyDefinition.mimetypes should be an array of string`);
  }

  // compared with the media type of the file as text: anything else would refuse every file
  const unusable: string | undefined = mimetypes.find((item) => !mediaTypeRegExp.test(item));
  if (unusable !== undefined) {
    throw new Error(
      `FilePropertyDefinition.mimetypes: "${unusable}" is not a media type such as image/png ` +
        `(no wildcards and no parameters: list each type)`,
    );
  }

  if (typeof maxSize !== 'number' || maxSize <= 0) {
    throw new Error(`FilePropertyDefinition.maxSize should be a positive number`);
  }

  if (verifyContent !== undefined && typeof verifyContent !== 'boolean') {
    throw new Error(`FilePropertyDefinition.verifyContent should be a boolean`);
  }

  validateError('FilePropertyDefinition', mimetypeError, 'mimetypeError');
  validateError('FilePropertyDefinition', maxSizeError, 'maxSizeError');
  validateError('FilePropertyDefinition', requiredError, 'requiredError');
}

function validateContextResponse(response: Response<any>, route: string) {
  const where: string = `The response declared for ${route} (@defineResponse or Context.response)`;
  if (!response || typeof response !== 'object') {
    throw new Error(`${where}: Context.response should be an object`);
  }
  if (typeof response.statusCode !== 'number' || response.statusCode <= 100 || response.statusCode >= 600) {
    throw new Error(`${where}: Response.statusCode should be a valid http response status code`);
  }
  if (response.title && typeof response.title !== 'string') {
    throw new Error(`${where}: Response.title should be a string`);
  }
  if (response.headers && typeof response.headers !== 'object') {
    throw new Error(`${where}: Response.headers should be an object`);
  }
  if (response.statusCode !== 204 && !response.body) {
    throw new Error(
      `${where}: Response.body should be defined or Response.statusCode should be changed to 204 (No Content)`,
    );
  }
}
