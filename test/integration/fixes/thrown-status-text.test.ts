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

describe("throw { statusCode: '404' }", () => {
  it('means 404, as it does in a returned response', async () => {
    const app = new AladoServer(baseOptions('fix-thrown-text'));
    const thrown: Record<string, any> = {
      text: { statusCode: '404', message: 'No such user' },
      word: { statusCode: 'ENOENT', message: 'secret' },
      error: Object.assign(new Error('secret'), { statusCode: '404' }),
    };
    for (const name in thrown) {
      app.get(`/${name}`, context(), () => {
        throw thrown[name];
      });
    }
    const port = await listen(app);
    try {
      const text = await send(port, { path: '/text' });
      assert.equal(text.status, 404);
      assert.deepEqual(text.json(), { message: 'No such user' });
      for (const path of [
        '/word',
        '/error',
      ]) {
        const r = await send(port, { path });
        assert.equal(r.status, 500);
        assert.deepEqual(r.json(), { message: 'Internal Server Error' });
      }
    } finally {
      await close(app);
    }
  });
});
