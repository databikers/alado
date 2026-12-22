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

describe('response bodies that are not JSON data', () => {
  it('are a 500 with a log entry that says what to send, instead of 200 {}', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-unsendable-platform', { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    const bodies: Record<string, () => unknown> = {
      'Readable.fromWeb': () => new Response('hello').body,
      arrayBuffer: () => new Blob(['hello']),
      toString: () => new URLSearchParams('a=1'),
      FormData: () => new FormData(),
      'an Error': () => new Error('x'),
      'Readable.from': () =>
        (async function* () {
          yield 'a';
        })(),
    };
    for (const name in bodies) {
      app.get(`/${encodeURIComponent(name)}`, context(), () => ({ statusCode: 200, body: bodies[name]() }));
    }
    class Money {
      constructor(private readonly amount: number) {}
    }
    app.get('/class', context(), () => ({ statusCode: 200, body: new Money(5) }));
    app.get('/date', context(), () => ({ statusCode: 200, body: new Date(0) }));
    app.get('/converted', context(), () => ({
      statusCode: 200,
      body: Readable.fromWeb(new Response('hello').body as any),
    }));
    const port = await listen(app);
    try {
      for (const name in bodies) {
        logged.length = 0;
        assert.equal((await send(port, { path: `/${encodeURIComponent(name)}` })).status, 500, name);
        assert.ok(logged[0]?.includes(name), `${name}: ${logged[0]}`);
      }
      assert.deepEqual((await send(port, { path: '/class' })).json(), { amount: 5 });
      assert.equal((await send(port, { path: '/date' })).json(), '1970-01-01T00:00:00.000Z');
      assert.equal((await send(port, { path: '/converted' })).text, 'hello');
    } finally {
      await close(app);
    }
  });
});
