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

describe('literal routes with characters that are percent-encoded in a URL', () => {
  it('are found under the URL a client sends', async () => {
    const app = new AladoServer(
      baseOptions('fix-encoded-literals', {
        cors: { enable: true },
        openApiDoc: { enable: true, route: '/api docs', info: { title: 'T', version: '1', description: 'd' } },
      }),
    );
    for (const path of [
      '/caf\u00e9',
      '/my file/list',
      '/~u',
      '/users/me',
      '/users/:id',
      '/a/:x',
    ]) {
      app.get(path, context({ options: { allowUnknownFields: true, isHidden: true } }), (req) => ({
        statusCode: 200,
        body: { path, ...req.path },
      }));
    }
    const port = await listen(app);
    const found = async (path: string) => (await send(port, { path })).json();
    try {
      assert.deepEqual(await found('/caf%C3%A9'), { path: '/caf\u00e9' });
      assert.deepEqual(await found('/my%20file/list'), { path: '/my file/list' });
      assert.deepEqual(await found('/%7Eu'), { path: '/~u' });
      assert.deepEqual(await found('/users/m%65'), { path: '/users/me' });
      assert.deepEqual(await found('/users/7'), { path: '/users/:id', id: '7' });
      assert.deepEqual(await found('/a/b%2Fc'), { path: '/a/:x', x: 'b/c' });
      assert.equal((await send(port, { path: '/users%2Fme' })).status, 404);
      assert.equal((await send(port, { path: '/caf%C3%A9', method: 'POST' })).status, 405);
      assert.equal((await send(port, { path: '/caf%C3%A9', method: 'OPTIONS' })).status, 204);
      assert.match((await send(port, { path: '/api%20docs' })).text, /<base href="\/api docs\/" \/>/);
      assert.equal((await send(port, { path: '/api%20docs/swagger.json' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
