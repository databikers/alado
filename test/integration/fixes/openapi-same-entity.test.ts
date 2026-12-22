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

describe('one entity name on routes with different bodies', () => {
  const route = (body: unknown, entity: string) =>
    context({ options: {}, response: { statusCode: 200, title: 'OK', body, entity } });
  const ref = (paths: any, path: string) => {
    const { schema } = paths[path].get.responses['200'].content['application/json'];
    return (schema.items ?? schema).$ref.split('/').pop();
  };
  const ok = () => ({ statusCode: 200 });

  it('keeps every schema', async () => {
    const app = new AladoServer(baseOptions('fix-doc-entity', { openApiDoc: docs }));
    app.get('/a', route({ id: 'x' }, 'User'), ok);
    app.get('/b', route({ id: 'x' }, 'User'), ok);
    app.get('/c', route({ name: 'x' }, 'User'), ok);
    app.get('/e', route({ code: 1 }, 'Error'), ok);
    const { paths, components } = await documented(app);
    assert.deepEqual(
      [
        '/a',
        '/b',
        '/c',
        '/e',
      ].map((path) => ref(paths, path)),
      [
        'User',
        'User',
        'User_2',
        'Error_2',
      ],
    );
    assert.deepEqual(Object.keys(components.schemas.User.properties), ['id']);
    assert.deepEqual(Object.keys(components.schemas.User_2.properties), ['name']);
    assert.deepEqual(Object.keys(components.schemas.Error.properties), ['message']);
  });

  it('an empty example takes the schema another route gives', async () => {
    const app = new AladoServer(baseOptions('fix-doc-entity-empty', { openApiDoc: docs }));
    app.get('/list', route([], 'User'), ok);
    app.get('/one', route({ id: 'x' }, 'User'), ok);
    app.get('/more', route([], 'User'), ok);
    const { components } = await documented(app);
    assert.deepEqual(Object.keys(components.schemas.User.properties), ['id']);
    assert.equal(components.schemas.User_2, undefined);
  });
});
