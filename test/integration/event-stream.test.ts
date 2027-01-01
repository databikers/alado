import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { AladoServer, EventSender, eventStream } from '../../src';
import { formatEvent } from '../../src/helpers';
import { baseOptions, close, listen, send } from '../helpers/http';

function create(appId: string, extra: Record<string, unknown> = {}) {
  const logged: Error[] = [];
  const app = new AladoServer(
    baseOptions(appId, { logger: { log: () => undefined, error: (e: Error) => logged.push(e) }, ...extra }),
  );
  return { app, logged };
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i++) {
    await sleep(5);
  }
  assert.ok(done());
};

// a client that stays until leave() is called
function connect(port: number, path: string) {
  const client = { text: '', status: 0, ended: false, failed: false, leave: () => req.destroy() };
  const req = http.get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
    client.status = res.statusCode as number;
    res.on('data', (chunk) => (client.text += chunk));
    res.on('end', () => (client.ended = true));
    res.on('error', () => (client.failed = true));
  });
  req.on('error', () => (client.failed = true));
  return client;
}

describe('eventStream()', () => {
  it('sends events as they are produced and ends with the function', async () => {
    const { app, logged } = create('sse-basic', { compression: { threshold: 0 } });
    let next: () => void = () => undefined;
    app.get('/events', { title: 'x' }, () =>
      eventStream(async (stream) => {
        await stream.send({ data: 'first' });
        await new Promise<void>((resolve) => (next = resolve));
        await stream.send({ event: 'token', id: 7, retry: 500, data: { a: 1 } });
      }),
    );
    const port = await listen(app);
    try {
      const client = connect(port, '/events');
      await until(() => client.text.includes('first'));
      assert.equal(client.text, ':\n\ndata: first\n\n');
      assert.equal(client.ended, false);
      next();
      await until(() => client.ended);
      assert.equal(client.text, ':\n\ndata: first\n\nevent: token\nid: 7\nretry: 500\ndata: {"a":1}\n\n');
      const whole = send(port, { path: '/events' });
      await sleep(30);
      next();
      const { headers } = await whole;
      assert.equal(headers['content-type'], 'text/event-stream');
      assert.equal(headers['cache-control'], 'no-cache, no-transform');
      assert.equal(headers['x-accel-buffering'], 'no');
      assert.deepEqual(logged, []);
    } finally {
      await close(app);
    }
  });

  it('opens before the first event, keeps a quiet stream alive, and takes headers', async () => {
    const { app } = create('sse-heartbeat');
    app.get('/quiet', { title: 'x' }, () =>
      eventStream((stream) => stream.closed, { heartbeatMs: 30, headers: { 'cache-control': 'no-store', 'X-A': '1' } }),
    );
    app.get('/silent', { title: 'x' }, () => eventStream((stream) => stream.closed, { heartbeatMs: 0 }));
    const port = await listen(app);
    try {
      const silent = connect(port, '/silent');
      const quiet = connect(port, '/quiet');
      await until(() => quiet.text.length >= 12);
      assert.match(quiet.text, /^(:\n\n)+$/);
      assert.equal(silent.status, 200);
      assert.equal(silent.text, ':\n\n');
      const head = await send(port, { method: 'HEAD', path: '/quiet' });
      assert.equal(head.headers['cache-control'], 'no-store');
      assert.equal(head.headers['x-a'], '1');
      quiet.leave();
      silent.leave();
    } finally {
      await close(app);
    }
  });

  it('ends the work when the client leaves: a loop, a listener and the signal', async () => {
    const { app, logged } = create('sse-leave');
    const source = new EventEmitter();
    const ends: string[] = [];
    app.get('/loop', { title: 'x' }, () =>
      eventStream(async (stream) => {
        try {
          for (;;) {
            await stream.send({ data: 'x' });
            await sleep(5);
          }
        } finally {
          ends.push('loop');
        }
      }),
    );
    app.get('/listener', { title: 'x' }, () =>
      eventStream(async (stream) => {
        const listener = (data: string) => stream.send({ data });
        source.on('data', listener);
        await stream.closed;
        // after the client left and before off(): not an unhandled rejection
        source.emit('data', 'late');
        source.off('data', listener);
        ends.push('listener');
      }),
    );
    app.get('/signal', { title: 'x' }, (req) =>
      eventStream(async () => {
        await sleep(10_000, undefined, { signal: req.signal }).finally(() => ends.push('signal'));
      }),
    );
    const port = await listen(app);
    try {
      for (const path of [
        '/loop',
        '/listener',
        '/signal',
      ]) {
        const client = connect(port, path);
        await until(() => client.status === 200 && client.text !== '');
        if (path === '/listener') {
          source.emit('data', 'hello');
          await until(() => client.text.includes('data: hello'));
        }
        client.leave();
        await until(() => ends.includes(path.slice(1)));
      }
      await sleep(20);
      assert.equal(source.listenerCount('data'), 0);
      assert.deepEqual(logged, []);
    } finally {
      await close(app);
    }
  });

  it('logs an error of the function once and closes the connection', async () => {
    const { app, logged } = create('sse-errors');
    let late = false;
    app.get('/fails', { title: 'x' }, () =>
      eventStream(async (stream) => {
        await stream.send({ data: 'x' });
        throw new Error('model failed');
      }),
    );
    // text of a user with a line break in an id would add fields of its own; here nobody awaits send()
    app.get('/injection', { title: 'x' }, () =>
      eventStream(async (stream) => {
        void stream.send({ data: 'x', id: '1\ndata: forged' });
        await stream.closed;
      }),
    );
    app.get('/late', { title: 'x' }, () =>
      eventStream(async (stream) => {
        await stream.closed;
        late = true;
        throw new Error('cleanup failed');
      }),
    );
    const port = await listen(app);
    try {
      const fails = connect(port, '/fails');
      await until(() => fails.failed);
      assert.equal(fails.ended, false, 'a cut stream does not look complete');
      const injection = connect(port, '/injection');
      await until(() => injection.failed);
      assert.ok(!injection.text.includes('forged'));
      const leaving = connect(port, '/late');
      await until(() => leaving.text !== '');
      leaving.leave();
      await until(() => late && logged.length >= 3);
      await sleep(20);
      assert.deepEqual(
        logged.map((e) => e.message),
        [
          'model failed',
          'The id of a server-sent event is one line of text, without line breaks',
          'cleanup failed',
        ],
      );
    } finally {
      await close(app);
    }
  });

  it('waits for a slow client and does not run for HEAD', async () => {
    const { app } = create('sse-slow');
    let sent = 0;
    let runs = 0;
    app.get('/fast', { title: 'x' }, () =>
      eventStream(async (stream) => {
        runs++;
        for (; sent < 5000; sent++) {
          await stream.send({ data: 'x'.repeat(10_000) });
        }
      }),
    );
    const port = await listen(app);
    try {
      assert.equal((await send(port, { method: 'HEAD', path: '/fast' })).status, 200);
      await sleep(20);
      assert.equal(runs, 0);
      const paused = await new Promise<http.IncomingMessage>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: '/fast', agent: false }, (res) => {
            res.pause();
            res.on('error', () => undefined);
            resolve(res);
          })
          .on('error', reject);
      });
      await sleep(150);
      const before = sent;
      assert.ok(before < 5000, `${before} events were produced for a client that reads nothing`);
      await sleep(50);
      assert.equal(sent, before);
      paused.resume();
      await until(() => sent === 5000);
    } finally {
      await close(app);
    }
  });

  it('formats events and refuses what cannot be one', () => {
    assert.equal(formatEvent({ data: 'a\nb\r\nc\rd' }), 'data: a\ndata: b\ndata: c\ndata: d\n\n');
    assert.equal(formatEvent({ data: '' }), 'data: \n\n');
    assert.equal(formatEvent({ data: null }), 'data: null\n\n');
    assert.throws(() => formatEvent({ data: undefined }), /has no data/);
    assert.throws(() => formatEvent({ data: 1, event: 'a\r' }), /event of a server-sent event/);
    assert.throws(() => formatEvent({ data: 1, retry: 1.5 }), /retry/);
    assert.throws(() => eventStream(undefined as unknown as (s: EventSender) => void), /takes the function/);
    assert.throws(() => eventStream(() => undefined, { heartbeatMs: -1 }), /heartbeatMs/);
  });

  it('is documented with the schema of an event', async () => {
    const { app } = create('sse-docs', {
      openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
    });
    const headers = { 'Content-Type': 'text/event-stream' };
    app.get('/json', { title: 'x', response: { statusCode: 200, headers, body: { token: 'a' } } }, () => ({
      statusCode: 200,
    }));
    app.get('/text', { title: 'x', response: { statusCode: 200, headers, body: 'a' as any } }, () => ({
      statusCode: 200,
    }));
    const port = await listen(app);
    try {
      const doc = (await send(port, { path: '/docs/swagger.json' })).json();
      const data = (path: string) =>
        doc.paths[path].get.responses['200'].content['text/event-stream'].itemSchema.properties.data;
      assert.deepEqual(data('/json'), {
        type: 'string',
        contentMediaType: 'application/json',
        contentSchema: { $ref: '#/components/schemas/GetJson200' },
      });
      assert.deepEqual(doc.components.schemas.GetJson200.properties, { token: { type: 'string' } });
      assert.deepEqual(data('/text'), { type: 'string' });
    } finally {
      await close(app);
    }
  });
});
