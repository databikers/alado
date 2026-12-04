import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { AladoServer } from '../../src';
import { baseOptions, close, listen, send } from '../helpers/http';

const context = (title: string): any => ({
  title,
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
});

describe('a handler that returns no usable response', () => {
  const cases: { path: string; returns: unknown; logged: RegExp }[] = [
    {
      path: '/undefined',
      returns: undefined,
      logged: /^Handler of GET \/undefined returned undefined instead of a response/,
    },
    { path: '/null', returns: null, logged: /^Handler of GET \/null returned null instead of a response/ },
    { path: '/string', returns: 'done', logged: /^Handler of GET \/string returned string instead of a response/ },
    {
      path: '/no-status',
      returns: { body: { a: 1 } },
      logged:
        /^Handler of GET \/no-status returned a response with statusCode undefined: it should be a number from 100 to 999$/,
    },
    {
      path: '/text-status',
      returns: { statusCode: 'ok' },
      logged: /^Handler of GET \/text-status returned a response with statusCode "ok"/,
    },
    {
      path: '/low-status',
      returns: { statusCode: 99 },
      logged: /^Handler of GET \/low-status returned a response with statusCode 99/,
    },
    {
      path: '/high-status',
      returns: { statusCode: 1000 },
      logged: /^Handler of GET \/high-status returned a response with statusCode 1000/,
    },
  ];

  it('is answered with 500 and logged with the route and what was returned', async () => {
    const errors: Error[] = [];
    const app = new AladoServer(
      baseOptions('handler-response-shape-1', {
        logger: { log: () => undefined, error: (e: Error) => errors.push(e) },
      }),
    );
    for (const { path, returns } of cases) {
      app.get(path, context(path), () => returns as any);
      app.post(`${path}-async`, context(`${path}-async`), async () => returns as any);
    }
    const port = await listen(app);
    try {
      for (const { path, logged } of cases) {
        errors.length = 0;
        const r = await send(port, { path });
        assert.equal(r.status, 500, path);
        assert.deepEqual(r.json(), { message: 'Internal Server Error' }, path);
        assert.equal(errors.length, 1, path);
        assert.match(errors[0].message, logged);

        errors.length = 0;
        const later = await send(port, { method: 'POST', path: `${path}-async` });
        assert.equal(later.status, 500, `${path}-async`);
        assert.equal(errors.length, 1, `${path}-async`);
        assert.match(errors[0].message, new RegExp(`^Handler of POST ${path}-async returned `));
      }
    } finally {
      await close(app);
    }
  });

  it('closes a stream body that will not be sent', async () => {
    const app = new AladoServer(baseOptions('handler-response-shape-3'));
    let stream: Readable | undefined;
    app.get('/stream', context('stream'), () => {
      stream = Readable.from(['never sent']);
      return { statusCode: 42, body: stream } as any;
    });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/stream' })).status, 500);
      assert.equal(stream?.destroyed, true);
    } finally {
      await close(app);
    }
  });

  it('leaves the statuses Node accepts as they were', async () => {
    const errors: Error[] = [];
    const app = new AladoServer(
      baseOptions('handler-response-shape-2', {
        logger: { log: () => undefined, error: (e: Error) => errors.push(e) },
      }),
    );
    app.get('/no-content', context('no-content'), () => ({ statusCode: 204 }));
    app.get('/teapot', context('teapot'), () => ({ statusCode: 418, body: { message: 'tea' } }));
    app.get('/text', context('text'), () => ({ statusCode: '201' }) as any);
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/no-content' })).status, 204);
      assert.equal((await send(port, { path: '/teapot' })).status, 418);
      assert.equal((await send(port, { path: '/text' })).status, 201);
      assert.deepEqual(errors, []);
    } finally {
      await close(app);
    }
  });
});
