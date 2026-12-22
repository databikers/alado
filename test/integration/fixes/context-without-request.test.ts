import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, Context } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

// compiled with the tests: the types have to accept it
const smallest: Context<{ ok: boolean }> = {
  title: 'Health',
  response: { statusCode: 200, body: { ok: true } },
};

describe('a route context with a title and a response only', () => {
  it('compiles and works', async () => {
    const app = new AladoServer(baseOptions('fix-smallest-context'));
    app.get('/health', smallest, () => ({ statusCode: 200, body: { ok: true } }));
    const port = await listen(app);
    try {
      assert.deepEqual((await send(port, { path: '/health' })).json(), { ok: true });
    } finally {
      await close(app);
    }
  });
});
