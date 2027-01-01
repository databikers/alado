import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import { brotliDecompressSync, createGunzip, gunzipSync } from 'node:zlib';
import { AladoServer } from '../../src';
import { negotiateCoding } from '../../src/helpers';
import { baseOptions, close, listen } from '../helpers/http';

const big = { text: 'привіт '.repeat(500) };
const json = JSON.stringify(big);

type Answer = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

function call(port: number, path: string, encoding?: string, method: string = 'GET'): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = encoding === undefined ? {} : { 'Accept-Encoding': encoding };
    const req = http.request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () =>
        resolve({ status: res.statusCode as number, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

function server(appId: string, extra: Record<string, unknown>, logged: unknown[] = []): AladoServer {
  const app = new AladoServer(
    baseOptions(appId, { logger: { log: () => undefined, error: (e: unknown) => logged.push(e) }, ...extra }),
  );
  const answers: Record<string, () => any> = {
    '/json': () => ({ body: big }),
    '/small': () => ({ body: { a: 1 } }),
    '/text': () => ({ headers: { 'content-type': 'text/plain', etag: '"v1"', vary: 'Cookie' }, body: json }),
    '/png': () => ({ headers: { 'Content-Type': 'image/png' }, body: Buffer.alloc(5000) }),
    '/untyped': () => ({ body: json }),
    '/own': () => ({ headers: { 'Content-Type': 'text/plain', 'Content-Encoding': 'zstd' }, body: json }),
    '/keep': () => ({
      headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'private, no-transform' },
      body: json,
    }),
    '/part': () => ({ statusCode: 206, headers: { 'Content-Type': 'text/plain' }, body: json }),
    '/length': () => ({
      headers: {
        'Content-Type': 'text/csv',
        'Content-Length': String(Buffer.byteLength(json)),
        'Accept-Ranges': 'bytes',
      },
      body: Readable.from([Buffer.from(json)], { objectMode: false }),
    }),
    '/wrong-length': () => ({ headers: { 'Content-Type': 'text/csv', 'Content-Length': '9' }, body: json }),
    '/stream': () => ({
      headers: { 'Content-Type': 'text/csv' },
      body: Readable.from([
        'a',
        json,
        'b',
      ]),
    }),
    '/broken-header': () => ({ headers: { 'Content-Type': 'text/plain', 'X-Bad': 'a\nb' }, body: json }),
  };
  for (const [
    path,
    answer,
  ] of Object.entries(answers)) {
    app.get(path, { title: path }, () => ({ statusCode: 200, ...answer() }));
  }
  return app;
}

describe('compression', () => {
  it('is off unless it is asked for', async () => {
    const app = server('compression-off', {});
    const port = await listen(app);
    const res = await call(port, '/json', 'gzip, br');
    assert.equal(res.headers['content-encoding'], undefined);
    assert.equal(res.headers.vary, undefined);
    assert.equal(res.body.toString(), json);
    await close(app);
  });

  it('compresses what the client accepts and leaves the rest', async () => {
    const logged: unknown[] = [];
    const app = server('compression-on', { compression: true }, logged);
    const port = await listen(app);
    try {
      const br = await call(port, '/json', 'gzip, deflate, br');
      assert.equal(br.headers['content-encoding'], 'br');
      assert.equal(br.headers.vary, 'Accept-Encoding');
      assert.equal(Number(br.headers['content-length']), br.body.length);
      assert.ok(br.body.length < json.length / 10);
      assert.equal(brotliDecompressSync(br.body).toString(), json);

      const gz = await call(port, '/text', 'gzip');
      assert.equal(gz.headers['content-encoding'], 'gzip');
      assert.equal(gz.headers.etag, 'W/"v1"');
      assert.equal(gz.headers.vary, 'Cookie, Accept-Encoding');
      assert.equal(gunzipSync(gz.body).toString(), json);

      const none = await call(port, '/json');
      assert.equal(none.headers['content-encoding'], undefined);
      assert.equal(none.headers.vary, 'Accept-Encoding', 'a cache keeps the two apart');
      assert.equal(none.body.toString(), json);

      for (const path of [
        '/small',
        '/png',
        '/untyped',
        '/own',
        '/keep',
        '/part',
      ]) {
        const res = await call(port, path, 'gzip, br');
        assert.equal(res.headers['content-encoding'], path === '/own' ? 'zstd' : undefined, path);
        assert.equal(Number(res.headers['content-length']), res.body.length, path);
      }

      const head = await call(port, '/json', 'br', 'HEAD');
      assert.equal(head.headers['content-encoding'], 'br');
      assert.equal(head.headers['content-length'], undefined);
      assert.equal(head.body.length, 0);
      assert.deepEqual(logged, []);

      // mistakes of a handler are answered as without compression, and nothing ends the process
      for (const path of [
        '/wrong-length',
        '/broken-header',
      ]) {
        const res = await call(port, path, 'br');
        assert.equal(res.status, 500, path);
        assert.deepEqual(JSON.parse(res.body.toString()), { message: 'Internal Server Error' });
      }
      assert.equal(logged.length, 2);
    } finally {
      await close(app);
    }
  });

  it('compresses streams, each chunk as it comes', async () => {
    const app = server('compression-stream', { compression: { encodings: ['gzip'] } });
    const source = new PassThrough();
    app.get('/live', { title: 'x' }, () => ({
      statusCode: 200,
      headers: { 'Content-Type': 'application/x-ndjson' },
      body: source as any,
    }));
    app.get('/events', { title: 'x' }, () => ({
      statusCode: 200,
      headers: { 'Content-Type': 'text/event-stream' },
      body: Readable.from(['data: 1\n\n']) as any,
    }));
    const port = await listen(app);
    try {
      assert.equal(gunzipSync((await call(port, '/stream', 'br, gzip')).body).toString(), `a${json}b`);
      const counted = await call(port, '/length', 'gzip');
      assert.equal(counted.headers['content-length'], undefined);
      assert.equal(counted.headers['accept-ranges'], undefined);
      assert.equal(gunzipSync(counted.body).toString(), json);
      assert.equal((await call(port, '/events', 'gzip')).headers['content-encoding'], undefined);

      source.write('{"n":1}\n');
      const first = await new Promise<string>((resolve, reject) => {
        http
          .get(
            { host: '127.0.0.1', port, path: '/live', agent: false, headers: { 'Accept-Encoding': 'gzip' } },
            (res) => {
              res.pipe(createGunzip()).once('data', (chunk) => resolve(String(chunk)));
            },
          )
          .on('error', reject);
      });
      assert.equal(first, '{"n":1}\n', 'the line arrives while the stream is open');
      source.end();
    } finally {
      await close(app);
    }
  });

  it('reads Accept-Encoding as RFC 9110 says', () => {
    const both = [
      'br',
      'gzip',
    ] as const;
    for (const [
      header,
      coding,
    ] of [
      [
        'gzip, br',
        'br',
      ],
      [
        'br;q=0.5, gzip;q=0.8',
        'gzip',
      ],
      [
        'GZIP',
        'gzip',
      ],
      [
        'x-gzip',
        'gzip',
      ],
      [
        '*',
        'br',
      ],
      [
        'br;q=0, *',
        'gzip',
      ],
      [
        'gzip;q=0',
        undefined,
      ],
      [
        'identity, gzip;q=0.5',
        undefined,
      ],
      [
        'deflate, zstd',
        undefined,
      ],
      [
        'gzip;q=x',
        undefined,
      ],
      [
        '',
        undefined,
      ],
      [
        undefined,
        undefined,
      ],
    ] as const) {
      assert.equal(negotiateCoding(header, both), coding, String(header));
    }
  });

  it('refuses options that cannot work', () => {
    for (const compression of [
      1,
      null,
      [],
      { level: 1 },
      { threshold: -1 },
      { encodings: [] },
      { encodings: ['zstd'] },
    ]) {
      assert.throws(() => server('compression-bad', { compression }), /AladoServerOptions\.compression/);
    }
  });
});
