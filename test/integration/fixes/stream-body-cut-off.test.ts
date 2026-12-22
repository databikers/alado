import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { Readable } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('a stream body that stops in the middle', () => {
  const run = async (appId: string, who: 'source' | 'client'): Promise<string[]> => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions(appId, { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    let body: Readable;
    app.get('/x', context(), () => {
      body = new Readable({ read() {} });
      body.push('the first part');
      return { statusCode: 200, body };
    });
    const port = await listen(app);
    try {
      await new Promise<void>((resolve) => {
        const req = request({ port, path: '/x', agent: false }, (res) => {
          res.on('error', () => undefined);
          res.on('close', () => resolve());
          res.once('data', () => (who === 'source' ? body.destroy() : req.destroy()));
        });
        req.on('error', () => undefined);
        req.end();
      });
      await wait(50);
    } finally {
      await close(app);
    }
    return logged;
  };

  it('is logged when its source closed, not when the client left', async () => {
    const logged = await run('fix-cut-off-1', 'source');
    assert.equal(logged.length, 1);
    assert.match(logged[0], /closed before its end/);
    assert.deepEqual(await run('fix-cut-off-2', 'client'), []);
  });
});
