import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context: any = {
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
};
const missing = () => createReadStream('/no/such/file');
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a stream body that is not sent, of a file that does not exist', () => {
  // an unhandled 'error' event would fail the test run itself
  it('is closed quietly for 204, an invalid status and a handler that answers after its timeout', async () => {
    const app = new AladoServer(baseOptions('fix-discarded-streams-1', { handlerTimeoutMs: 40 }));
    app.get('/204', context, () => ({ statusCode: 204, body: missing() }));
    app.get('/99', context, () => ({ statusCode: 99, body: missing() }));
    app.get('/late', context, async () => {
      await pause(100);
      return { statusCode: 200, body: missing() };
    });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/204' })).status, 204);
      assert.equal((await send(port, { path: '/99' })).status, 500);
      assert.equal((await send(port, { path: '/late' })).status, 503);
      await pause(150);
      assert.equal((await send(port, { path: '/204' })).status, 204, 'the server goes on');
    } finally {
      await close(app);
    }
  });

  it('is closed quietly when a beforeSend hook replaces the response', async () => {
    const app = new AladoServer(
      baseOptions('fix-discarded-streams-2', { hooks: { beforeSend: () => ({ statusCode: 200, body: 'other' }) } }),
    );
    app.get('/x', context, () => ({ statusCode: 200, body: missing() }));
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/x' })).text, 'other');
      await pause(50);
      assert.equal((await send(port, { path: '/x' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
