import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../src';
import { baseOptions } from '../helpers/http';

const error = { statusCode: 400, message: 'bad' };
const json = { 'Content-Type': 'application/json' };
// a handler that is not a built validator, so nothing describes the field
const plain = () => ({ validation: { handler: (v: unknown) => typeof v === 'string', error } });
const file = () => ({
  mimetypes: ['image/png'],
  maxSize: 1024,
  required: false,
  mimetypeError: error,
  maxSizeError: error,
  requiredError: error,
});

function operationOf(method: 'get' | 'post', path: string, request: any): any {
  const app = new AladoServer(
    baseOptions('openapi-field-schema', {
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
  return (app as any).router.openApiDocObject.paths[path][method];
}

describe('OpenAPI schema of fields without @documentProperty', () => {
  it('gives header and query parameters a schema', () => {
    const operation = operationOf('get', '/items', { headers: { 'X-Trace': plain() }, query: { q: plain() } });
    for (const name of [
      'X-Trace',
      'q',
    ]) {
      assert.deepEqual(operation.parameters.find((p: any) => p.name === name).schema, {}, name);
    }
  });

  it('lists a body property instead of leaving it out', () => {
    const operation = operationOf('post', '/items', { body: { name: plain() } });
    const schema = operation.requestBody.content['application/json'].schema;
    assert.deepEqual(Object.keys(schema.properties), ['name']);
    assert.deepEqual(JSON.parse(JSON.stringify(schema)).properties, { name: {} });
  });

  it('lists a multipart body property next to the files', () => {
    const operation = operationOf('post', '/uploads', { body: { caption: plain() }, files: { image: file() } });
    const schema = operation.requestBody.content['multipart/form-data'].schema;
    assert.deepEqual(schema.properties.caption, {});
    assert.deepEqual(schema.properties.image, { type: 'string', format: 'binary' });
  });
});

describe('OpenAPI body properties with @documentProperty', () => {
  it('keep the documented description and example', () => {
    const operation = operationOf('post', '/items', {
      body: {
        name: {
          ...plain(),
          openApiDoc: { schema: { type: 'string' }, description: 'Display name', example: 'Ann' },
        },
      },
    });
    assert.deepEqual(operation.requestBody.content['application/json'].schema.properties.name, {
      type: 'string',
      description: 'Display name',
      example: 'Ann',
    });
  });
});
