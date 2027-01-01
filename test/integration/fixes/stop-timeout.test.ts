import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { PassThrough } from 'node:stream';
import { AladoServer } from '../../../src';
import { baseOptions, listen, send } from '../../helpers/http';

const context: any = { title: 'x', response: { statusCode: 200, body: {} } };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function stopped(app: AladoServer): Promise<{ ms: number; error?: Error }> {
  const startedAt = performance.now();
  return new Promise((resolve) => app.stop((error) => resolve({ ms: performance.now() - startedAt, error })));
}

// an event stream with its first event received
function openStream(port: number): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/events', agent: false }, (res) => {
        res.on('error', () => undefined);
        res.once('data', () => resolve(res));
      })
      .on('error', reject);
  });
}

describe('stopTimeoutMs', () => {
  it('ends stop() with an event stream open, and closes the stream', async () => {
    const logged: unknown[] = [];
    const app = new AladoServer(
      baseOptions('fix-stop-timeout-1', { stopTimeoutMs: 150, logger: { log: (m: unknown) => logged.push(m) } }),
    );
    let source: PassThrough;
    app.get('/events', context, () => {
      source = new PassThrough();
      source.write('data: hi\n\n');
      return { statusCode: 200, headers: { 'Content-Type': 'text/event-stream' }, body: source } as any;
    });
    const port = await listen(app);
    const stream = await openStream(port);
    const closed = new Promise<void>((resolve) => stream.once('close', resolve));
    const { ms, error } = await stopped(app);
    assert.equal(error, undefined);
    assert.ok(ms >= 140 && ms < 2000, `${ms} ms`);
    await closed;
    await wait(20);
    assert.equal(source.destroyed, true, 'the source of the stream is closed too');
    assert.match(String(logged[0]), /stop\(\) waited 150 ms, 1 connection/);
    // the server can start again
    await listen(app);
    await stopped(app);
  });

  it('ends it with an upgraded connection open', async () => {
    const app = new AladoServer(baseOptions('fix-stop-timeout-2', { stopTimeoutMs: 100 }));
    const port = await listen(app);
    ((app as any).server as http.Server).on('upgrade', (_req, socket) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n');
    });
    const client = net.connect(port, '127.0.0.1');
    client.on('error', () => undefined);
    client.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n');
    await new Promise<void>((resolve) => client.once('data', () => resolve()));
    assert.ok((await stopped(app)).ms < 2000);
  });

  it('still answers a request that finishes in time, and does not wait longer than it takes', async () => {
    const app = new AladoServer(baseOptions('fix-stop-timeout-3', { stopTimeoutMs: 5000 }));
    app.get('/slow', context, async () => {
      await wait(150);
      return { statusCode: 200, body: { done: true } };
    });
    const port = await listen(app);
    const answer = send(port, { path: '/slow' });
    await wait(50);
    const { ms } = await stopped(app);
    assert.deepEqual((await answer).json(), { done: true });
    assert.ok(ms < 1500, `${ms} ms`);
  });

  it('is 60 s by default, never shorter than handlerTimeoutMs, and 0 waits without a limit', async () => {
    const limit = (extra: Record<string, unknown>) =>
      (new AladoServer(baseOptions('fix-stop-timeout-4', extra)) as any).stopTimeoutMs;
    assert.equal(limit({}), 60_000);
    assert.equal(limit({ handlerTimeoutMs: 300_000 }), 300_000);
    assert.equal(limit({ handlerTimeoutMs: 300_000, stopTimeoutMs: 10 }), 10);
    for (const stopTimeoutMs of [
      -1,
      NaN,
      Infinity,
      2 ** 31,
      '100',
    ]) {
      assert.throws(() => limit({ stopTimeoutMs }), /stopTimeoutMs should be a number of milliseconds/);
    }
    const app = new AladoServer(baseOptions('fix-stop-timeout-5', { stopTimeoutMs: 0 }));
    const source = new PassThrough();
    source.write('x');
    app.get('/events', context, () => ({ statusCode: 200, body: source }) as any);
    await openStream(await listen(app));
    let done = false;
    const stop = stopped(app).then(() => (done = true));
    await wait(200);
    assert.equal(done, false);
    source.end();
    await stop;
  });
});
