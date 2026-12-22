import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context: any = {
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('a stream body that fails while a beforeSend hook is awaited', () => {
  it('is answered as an error: 404 for a missing file, 500 otherwise', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-stream-during-hook-1', {
        logger: { log() {}, error: (e: Error) => logged.push(e.message) },
        hooks: { beforeSend: () => pause(30) },
      }),
    );
    app.get('/missing', context, () => ({ statusCode: 200, body: createReadStream('/no/such/file') }));
    app.get('/lost', context, () => {
      const body = new Readable({ read() {} });
      setTimeout(() => body.destroy(new Error('db lost')), 5);
      return { statusCode: 200, body };
    });
    app.get('/file', context, () => ({ statusCode: 200, body: createReadStream(__filename) }));
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/missing' })).status, 404);
      const lost = await send(port, { path: '/lost' });
      assert.equal(lost.status, 500);
      assert.deepEqual(lost.json(), { message: 'Internal Server Error' });
      assert.deepEqual(logged, ['db lost']);
      const file = await send(port, { path: '/file' });
      assert.equal(file.status, 200);
      assert.match(file.text, /while a beforeSend hook is awaited/);
    } finally {
      await close(app);
    }
  });
});
