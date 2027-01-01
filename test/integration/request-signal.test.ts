import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { AladoServer } from '../../src';
import { baseOptions, close, listen, send } from '../helpers/http';

type Logged = { message: string; name: string };

function create(appId: string, extra: Record<string, unknown> = {}) {
  const logged: Logged[] = [];
  const app = new AladoServer(
    baseOptions(appId, { logger: { log: () => undefined, error: (e: Logged) => logged.push(e) }, ...extra }),
  );
  return { app, logged };
}

// a request whose client leaves after `ms`
function leave(port: number, path: string, ms: number): void {
  const req = http.get({ host: '127.0.0.1', port, path, agent: false });
  req.on('error', () => undefined);
  setTimeout(() => req.destroy(), ms);
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !done(); i++) {
    await sleep(5);
  }
  assert.ok(done());
};

describe('request.signal', () => {
  it('fires when the client leaves, and the cancelled handler is not logged as a failure', async () => {
    const { app, logged } = create('signal-client');
    let reason: any;
    let error: any;
    app.get('/slow', { title: 'x' }, async (req) => {
      try {
        await sleep(5000, undefined, { signal: req.signal });
      } catch (e) {
        error = e;
        reason = req.signal.reason;
        throw e;
      }
      return { statusCode: 200 };
    });
    app.get('/broken', { title: 'x' }, async (req) => {
      await sleep(5000, undefined, { signal: req.signal }).catch(() => undefined);
      throw new Error('a real failure');
    });
    const port = await listen(app);
    try {
      leave(port, '/slow', 40);
      await until(() => error !== undefined);
      await sleep(20);
      assert.equal(reason.name, 'AbortError');
      assert.match(reason.message, /client closed/);
      assert.deepEqual(logged, []);
      leave(port, '/broken', 40);
      await until(() => logged.length === 1);
      assert.equal(logged[0].message, 'a real failure');
    } finally {
      await close(app);
    }
  });

  it('cancels a fetch', async () => {
    const upstream = http.createServer(() => undefined);
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    let closed = false;
    upstream.on('connection', (socket) => socket.once('close', () => (closed = true)));
    const { app, logged } = create('signal-fetch');
    app.get('/proxy', { title: 'x' }, async (req) => {
      await fetch(`http://127.0.0.1:${(upstream.address() as any).port}`, { signal: req.signal });
      return { statusCode: 200 };
    });
    const port = await listen(app);
    try {
      leave(port, '/proxy', 60);
      await until(() => closed);
      await sleep(20);
      assert.deepEqual(logged, []);
    } finally {
      await close(app);
      upstream.close();
    }
  });

  it('fires at handlerTimeoutMs, after the 503', async () => {
    const { app, logged } = create('signal-timeout', { handlerTimeoutMs: 60 });
    let reason: any;
    let late: boolean | undefined;
    app.get('/slow', { title: 'x' }, async (req) => {
      await sleep(5000, undefined, { signal: req.signal }).catch((e) => {
        reason = req.signal.reason;
        throw e;
      });
      return { statusCode: 200 };
    });
    app.get('/late', { title: 'x' }, async (req) => {
      await sleep(150);
      // read for the first time when it is over already
      late = req.signal.aborted && req.signal.reason.name === 'TimeoutError';
      return { statusCode: 200 };
    });
    const auth = {
      inputProperty: 'headers.x-key',
      outputProperty: 'auth.user',
      error: { statusCode: 401, message: 'no' },
      handler: () => 'u',
    };
    app.get('/quick', { title: 'x', auth }, (req) => ({ statusCode: 200, body: { aborted: req.signal.aborted } }));
    const port = await listen(app);
    try {
      const res = await send(port, { path: '/slow' });
      assert.equal(res.status, 503);
      await until(() => reason !== undefined);
      await sleep(10);
      assert.equal(reason.name, 'TimeoutError');
      assert.equal(logged.length, 1, 'the timeout is logged once');
      assert.match(logged[0].message, /did not answer within 60 ms/);
      await send(port, { path: '/late' });
      await until(() => late !== undefined);
      assert.equal(late, true);
      assert.deepEqual((await send(port, { path: '/quick', headers: { 'X-Key': 'a' } })).json(), { aborted: false });
    } finally {
      await close(app);
    }
  });

  it('stays quiet after an answer, is one signal for the hooks and the handler, and knows a client that left', async () => {
    const seen: AbortSignal[] = [];
    let left: boolean | undefined;
    const { app } = create('signal-quiet', {
      hooks: {
        onRequest: (req: any) => void seen.push(req.signal),
        onFinished: (req: any) => void seen.push(req.signal),
      },
    });
    app.get('/x', { title: 'x' }, (req) => {
      seen.push(req.signal);
      return { statusCode: 200, body: { keys: Object.keys(req).includes('signal') } };
    });
    app.get('/late', { title: 'x' }, async () => {
      await sleep(100);
      return { statusCode: 200 };
    });
    app.get('/gone', { title: 'x' }, async (req) => {
      await new Promise<void>((resolve) => req.request.socket.once('close', () => setImmediate(resolve)));
      left = req.signal.aborted;
      return { statusCode: 200 };
    });
    const port = await listen(app);
    try {
      assert.deepEqual((await send(port, { path: '/x' })).json(), { keys: false });
      await until(() => seen.length === 3);
      assert.ok(seen[0] instanceof AbortSignal);
      assert.ok(seen.every((signal) => signal === seen[0] && !signal.aborted));
      leave(port, '/gone', 30);
      await until(() => left !== undefined);
      assert.equal(left, true);
    } finally {
      await close(app);
    }
  });
});
