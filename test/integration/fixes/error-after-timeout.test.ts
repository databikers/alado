import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('a handler that fails after the 503 of handlerTimeoutMs', () => {
  it('has its error logged: it is often the reason for the timeout', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-late-error', {
        handlerTimeoutMs: 30,
        logger: { log() {}, error: (e: Error) => logged.push(e.message) },
      }),
    );
    app.get('/x', context(), async () => {
      await wait(150);
      throw new Error('connect ETIMEDOUT db:5432');
    });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/x' })).status, 503);
      await wait(250);
      assert.equal(logged.length, 2);
      assert.match(logged[0], /did not answer within 30 ms/);
      assert.equal(logged[1], 'connect ETIMEDOUT db:5432');
    } finally {
      await close(app);
    }
  });
});
