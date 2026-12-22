import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});
const docs = { enable: true, route: '/docs', info: { title: 'T', version: '1', description: 'd' } };
const documented = async (app: AladoServer) => {
  const port = await listen(app);
  try {
    const r = await send(port, { path: '/docs/swagger.json' });
    assert.equal(r.status, 200, r.text);
    return r.json();
  } finally {
    await close(app);
  }
};

describe('bigints in the OpenAPI document', () => {
  it('are written as numbers, or as text when a number cannot hold them', async () => {
    const app = new AladoServer(baseOptions('fix-doc-bigint', { openApiDoc: docs }));
    const field = (example: bigint) => ({
      validation: { handler: validate.bigint().build(), error: { statusCode: 400, message: 'bad' } },
      openApiDoc: { example },
    });
    app.post(
      '/x',
      context({ options: {}, request: { body: { small: field(BigInt(1)), big: field(BigInt('9007199254740993')) } } }),
      () => ({ statusCode: 200 }),
    );
    const { paths } = await documented(app);
    const { properties } = paths['/x'].post.requestBody.content['application/json'].schema;
    assert.equal(properties.small.example, 1);
    assert.equal(properties.big.example, '9007199254740993');
  });
});
