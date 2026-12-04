import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { AladoServer } from '../../src';
import { baseOptions, listen } from '../helpers/http';

const context = (title: string): any => ({
  title,
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
});

type Answer = { status: number; connection: string | undefined };

function get(port: number, path: string, agent: http.Agent): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: '127.0.0.1', port, path, agent }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode as number, connection: res.headers.connection }));
    });
    request.on('error', reject);
  });
}

const stopped = (app: AladoServer) => new Promise<Error | undefined>((resolve) => app.stop(resolve));
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function server(appId: string): AladoServer {
  // a keepAliveTimeout far longer than the test: a connection kept alive would hold stop() back
  const app = new AladoServer(baseOptions(appId, { serverOptions: { keepAliveTimeout: 30_000 } }));
  app.get('/fast', context('fast'), () => ({ statusCode: 200, body: { ok: true } }));
  app.get('/slow', context('slow'), async () => {
    await pause(300);
    return { statusCode: 200, body: { ok: true } };
  });
  return app;
}

describe('stop() with requests still running', () => {
  it('answers them, closes their connections and does not wait for keepAliveTimeout', async () => {
    const app = server('stop-keep-alive-1');
    const port = await listen(app);
    const agent = new http.Agent({ keepAlive: true });
    try {
      const running = get(port, '/slow', agent);
      await pause(50);
      const from = Date.now();
      const whenStopped = stopped(app);
      const answer = await running;
      assert.equal(answer.status, 200);
      assert.equal(answer.connection, 'close');
      assert.equal(await whenStopped, undefined);
      assert.ok(Date.now() - from < 5000, `stop() took ${Date.now() - from} ms`);
      assert.equal(app.listening, false);
    } finally {
      agent.destroy();
    }
  });

  it('keeps connections alive while the server runs, also after it was stopped and started again', async () => {
    const app = server('stop-keep-alive-2');
    const agent = new http.Agent({ keepAlive: true });
    try {
      let port = await listen(app);
      assert.equal((await get(port, '/fast', agent)).connection, 'keep-alive');
      agent.destroy();
      assert.equal(await stopped(app), undefined);
      port = await listen(app);
      const again = new http.Agent({ keepAlive: true });
      try {
        assert.equal((await get(port, '/fast', again)).connection, 'keep-alive');
      } finally {
        again.destroy();
      }
    } finally {
      await stopped(app);
    }
  });
});
