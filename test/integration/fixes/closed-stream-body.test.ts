import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('a stream body that is closed before it is sent', () => {
  it('is answered with 500 and logged', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-closed-stream', { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    app.get('/closed', context(), () => {
      const body = Readable.from(['hello']);
      body.destroy();
      return { statusCode: 200, body };
    });
    app.get('/read', context(), async () => {
      const body = Readable.from(['hello'], { autoDestroy: false });
      for await (const _ of body.iterator({ destroyOnReturn: false })) {
        // read it all
      }
      return { statusCode: 200, body };
    });
    app.get('/ok', context(), () => ({ statusCode: 200, body: Readable.from(['hello']) }));
    const port = await listen(app);
    try {
      const closed = await send(port, { path: '/closed' });
      assert.equal(closed.status, 500);
      assert.deepEqual(closed.json(), { message: 'Internal Server Error' });
      assert.match(logged[0], /stream body of the response was closed before it was sent/);
      assert.equal((await send(port, { path: '/read' })).status, 500);
      assert.equal(logged.length, 2);
      assert.equal((await send(port, { path: '/ok' })).text, 'hello');
    } finally {
      await close(app);
    }
  });
});
