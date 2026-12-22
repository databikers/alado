import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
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

describe('a schema written by hand as the body of a response', () => {
  it('is documented as it is', async () => {
    const app = new AladoServer(baseOptions('fix-doc-schema-body', { openApiDoc: docs }));
    const user = { type: 'object', properties: { id: { type: 'string', format: 'uuid' } }, required: ['id'] };
    const route = (body: unknown, entity: string) =>
      context({ options: {}, response: { statusCode: 200, title: 'OK', body, entity } });
    app.get('/user', route(user, 'User'), () => ({ statusCode: 200 }));
    app.get('/users', route([user], 'Listed'), () => ({ statusCode: 200 }));
    app.get('/data', route({ type: 'admin', name: 'x' }, 'Data'), () => ({ statusCode: 200 }));
    const { components } = await documented(app);
    assert.deepEqual(components.schemas.User, user);
    assert.deepEqual(components.schemas.Listed, user);
    assert.deepEqual(components.schemas.Data.properties, { type: { type: 'string' }, name: { type: 'string' } });
  });
});
