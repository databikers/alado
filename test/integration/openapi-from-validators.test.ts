import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../src';
import { baseOptions } from '../helpers/http';

const error = { statusCode: 400, message: 'bad' };
const json = { 'Content-Type': 'application/json' };
const field = (handler: any, openApiDoc?: any) => ({ validation: { handler, error }, openApiDoc });

function operationOf(method: 'get' | 'post', path: string, request: any): any {
  const app = new AladoServer(
    baseOptions('openapi-from-validators', {
      openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
    }),
  );
  app[method](
    path,
    {
      title: 't',
      request,
      options: { allowUnknownFields: false },
      response: { statusCode: 200, headers: json, body: {} },
    } as any,
    async () => ({ statusCode: 200 }),
  );
  return (app as any).router.openApiDocObject.paths[path.replace(/:(\w+)/g, '{$1}')][method];
}

describe('OpenAPI request schemas from validators', () => {
  it('documents body properties from their validators', () => {
    const operation = operationOf('post', '/users', {
      body: {
        email: field(validate.string().email().required().build()),
        age: field(validate.number().integer().min(18).build()),
        role: field(validate.string().enum('admin', 'user').build()),
      },
    });
    const schema = operation.requestBody.content['application/json'].schema;
    assert.deepEqual(schema.properties, {
      email: { type: 'string', format: 'email' },
      age: { type: 'integer', minimum: 18 },
      role: {
        type: 'string',
        enum: [
          'admin',
          'user',
        ],
      },
    });
    assert.deepEqual(schema.required, ['email']);
  });

  it('documents path, query and header parameters from their validators', () => {
    const operation = operationOf('get', '/users/:id', {
      path: { id: field(validate.string().uuid().required().build()) },
      query: { page: field(validate.number().integer().positive().build()) },
      headers: { 'X-Trace': field(validate.string().length(16).build()) },
    });
    const schemaOf = (name: string) => operation.parameters.find((p: any) => p.name === name).schema;
    assert.deepEqual(schemaOf('id'), { type: 'string', format: 'uuid' });
    assert.deepEqual(schemaOf('page'), { type: 'integer', minimum: 0, exclusiveMinimum: true });
    assert.deepEqual(schemaOf('X-Trace'), { type: 'string', minLength: 16, maxLength: 16 });
  });

  it('puts the keys of @documentProperty on top of the derived schema', () => {
    const operation = operationOf('post', '/users', {
      body: {
        name: field(validate.string().min(2).max(50).build(), {
          schema: { maxLength: 40 },
          description: 'Display name',
          example: 'Ann',
        }),
        nick: field(validate.string().build(), { description: 'Without a schema' }),
      },
    });
    const properties = operation.requestBody.content['application/json'].schema.properties;
    assert.deepEqual(properties.name, {
      type: 'string',
      minLength: 2,
      maxLength: 40,
      description: 'Display name',
      example: 'Ann',
    });
    assert.deepEqual(properties.nick, { type: 'string', description: 'Without a schema' });
  });

  it('keeps a path parameter a string when nothing describes it', () => {
    const operation = operationOf('get', '/files/:name', {
      path: { name: field((v: unknown) => typeof v === 'string') },
    });
    assert.deepEqual(operation.parameters[0].schema, { type: 'string' });
  });

  it('still refuses a @documentProperty schema that is not an object', () => {
    assert.throws(
      () => operationOf('post', '/users', { body: { name: field(validate.string().build(), { schema: 'string' }) } }),
      /openApiDoc\.schema should be an object/,
    );
  });
});
