import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoServer,
  FinishedInfo,
  RateLimit,
  Request,
  defineResponse,
  get,
  initializeApplication,
  post,
  rateLimit,
  withAuth,
} from '../../src';
import { RawResponse, baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const context = (title: string, extra: Record<string, unknown> = {}): any => ({
  title,
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});
const ok = () => ({ statusCode: 200, headers: json, body: { ok: true } });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// a window far longer than a test: nothing leaves it while the test runs
const minute = 60_000;

async function withApp(
  appId: string,
  limit: RateLimit | undefined,
  extra: Record<string, unknown>,
  define: (app: AladoServer) => void,
  run: (port: number) => Promise<void>,
): Promise<void> {
  // trustProxy: the tests are different clients through X-Forwarded-For
  const app = new AladoServer(baseOptions(appId, { rateLimit: limit, trustProxy: true, ...extra }));
  define(app);
  const port = await listen(app);
  try {
    await run(port);
  } finally {
    await close(app);
  }
}

const from = (ip: string, path: string, method: string = 'GET', headers: Record<string, string> = {}) =>
  ({ path, method, headers: { 'X-Forwarded-For': ip, ...headers } }) as const;

async function statuses(port: number, count: number, request: Parameters<typeof send>[1]): Promise<number[]> {
  const seen: number[] = [];
  for (let i = 0; i < count; i++) {
    seen.push((await send(port, request)).status);
  }
  return seen;
}

function assertTooMany(r: RawResponse): void {
  assert.equal(r.status, 429);
  assert.deepEqual(r.json(), { message: 'Too Many Requests' });
  assert.match(r.headers['retry-after'] as string, /^[1-9]\d*$/);
}

describe('rateLimit of the server', () => {
  it('lets an address make `requests` requests per window across the whole API, then answers 429', async () => {
    await withApp(
      'rate-limit-1',
      { requests: 3, windowMs: minute },
      {},
      (app) => {
        app.get('/a', context('a'), ok);
        app.post('/b', context('b'), ok);
      },
      async (port) => {
        assert.equal((await send(port, from('203.0.113.1', '/a'))).status, 200);
        assert.equal((await send(port, from('203.0.113.1', '/b', 'POST'))).status, 200);
        // a path that does not exist counts too
        assert.equal((await send(port, from('203.0.113.1', '/nowhere'))).status, 404);
        const refused = await send(port, from('203.0.113.1', '/a'));
        assertTooMany(refused);
        // to the end of the window, plus a third of one for the first request to leave
        const retryAfter = Number(refused.headers['retry-after']);
        assert.ok(retryAfter >= 20 && retryAfter <= 80, `Retry-After ${retryAfter}`);
        assertTooMany(await send(port, from('203.0.113.1', '/nowhere')));
        assertTooMany(await send(port, from('203.0.113.1', '/b', 'POST')));
        // another address has its own count
        assert.deepEqual(
          await statuses(port, 3, from('203.0.113.2', '/a')),
          [
            200,
            200,
            200,
          ],
        );
        assertTooMany(await send(port, from('203.0.113.2', '/a')));
      },
    );
  });

  it('counts the addresses of one IPv6 /64 network together', async () => {
    await withApp(
      'rate-limit-2',
      { requests: 2, windowMs: minute },
      {},
      (app) => app.get('/a', context('a'), ok),
      async (port) => {
        assert.equal((await send(port, from('2001:db8:1:2::1', '/a'))).status, 200);
        assert.equal((await send(port, from('2001:db8:1:2:aaaa::9', '/a'))).status, 200);
        assertTooMany(await send(port, from('2001:db8:1:2:ffff:ffff:ffff:ffff', '/a')));
        assert.equal((await send(port, from('2001:db8:1:3::1', '/a'))).status, 200);
      },
    );
  });

  it('lets requests through again once the window has passed', async () => {
    await withApp(
      'rate-limit-3',
      { requests: 2, windowMs: 250 },
      {},
      (app) => app.get('/a', context('a'), ok),
      async (port) => {
        assert.deepEqual(
          await statuses(port, 3, from('203.0.113.1', '/a')),
          [
            200,
            200,
            429,
          ],
        );
        // two windows: nothing of the first is counted any more
        await pause(550);
        assert.deepEqual(
          await statuses(port, 2, from('203.0.113.1', '/a')),
          [
            200,
            200,
          ],
        );
      },
    );
  });

  it('with perEndpoint counts each endpoint for itself, by method and path as registered', async () => {
    await withApp(
      'rate-limit-4',
      { requests: 2, windowMs: minute, perEndpoint: true },
      {},
      (app) => {
        app.get('/users/:id', context('user', { options: { allowUnknownFields: true, isHidden: true } }), ok);
        app.post('/users/:id', context('update', { options: { allowUnknownFields: true, isHidden: true } }), ok);
        app.get('/orders', context('orders'), ok);
      },
      async (port) => {
        const ip = '203.0.113.1';
        // one endpoint whatever the id
        assert.equal((await send(port, from(ip, '/users/1'))).status, 200);
        assert.equal((await send(port, from(ip, '/users/2'))).status, 200);
        assertTooMany(await send(port, from(ip, '/users/3')));
        // HEAD is answered by the GET route and counted with it
        assert.equal((await send(port, from(ip, '/users/1', 'HEAD'))).status, 429);
        // other endpoints still have their own count
        assert.deepEqual(
          await statuses(port, 3, from(ip, '/users/1', 'POST')),
          [
            200,
            200,
            429,
          ],
        );
        assert.deepEqual(
          await statuses(port, 3, from(ip, '/orders')),
          [
            200,
            200,
            429,
          ],
        );
        // paths that match no route share one count per address
        assert.equal((await send(port, from(ip, '/x'))).status, 404);
        assert.equal((await send(port, from(ip, '/orders', 'DELETE'))).status, 405);
        assertTooMany(await send(port, from(ip, '/y')));
        // and another address starts from nothing
        assert.equal((await send(port, from('203.0.113.2', '/users/1'))).status, 200);
      },
    );
  });

  it('refuses before authentication, the body and the handler, with the CORS headers; preflights are not counted', async () => {
    let authenticated: number = 0;
    let handled: number = 0;
    const auth = {
      inputProperty: 'headers.authorization',
      outputProperty: 'auth.user',
      handler: () => {
        authenticated++;
        return { id: 1 };
      },
      error: { statusCode: 401, message: 'Unauthorized' },
    };
    await withApp(
      'rate-limit-5',
      { requests: 2, windowMs: minute },
      { cors: { enable: true, allowedOrigin: 'https://app.example.com' } },
      (app) =>
        app.post('/items', context('create', { auth, options: { allowUnknownFields: true, isHidden: true } }), () => {
          handled++;
          return { statusCode: 201, headers: json, body: {} };
        }),
      async (port) => {
        const headers = {
          'X-Forwarded-For': '203.0.113.1',
          Origin: 'https://app.example.com',
          Authorization: 'Bearer t',
        };
        for (let i = 0; i < 5; i++) {
          const preflight = await send(port, {
            method: 'OPTIONS',
            path: '/items',
            headers: { ...headers, 'Access-Control-Request-Method': 'POST' },
          });
          assert.equal(preflight.status, 204);
        }
        assert.equal((await sendJson(port, 'POST', '/items', { a: 1 }, headers)).status, 201);
        assert.equal((await sendJson(port, 'POST', '/items', { a: 1 }, headers)).status, 201);
        const refused = await sendJson(port, 'POST', '/items', { a: 1 }, headers);
        assertTooMany(refused);
        assert.equal(refused.headers['access-control-allow-origin'], 'https://app.example.com');
        assert.equal(authenticated, 2);
        assert.equal(handled, 2);
      },
    );
  });

  it('goes through the beforeSend and onFinished hooks, and counts the docs', async () => {
    const finished: number[] = [];
    await withApp(
      'rate-limit-6',
      { requests: 2, windowMs: minute },
      {
        openApiDoc: { enable: true, route: '/docs', info: {} },
        hooks: {
          beforeSend: (request: Request, response: any) => {
            response.headers = { ...response.headers, 'X-Seen': String(response.statusCode) };
          },
          onFinished: (request: Request, info: FinishedInfo) => void finished.push(info.statusCode),
        },
      },
      (app) => app.get('/a', context('a'), ok),
      async (port) => {
        assert.equal((await send(port, from('203.0.113.1', '/docs/swagger.json'))).status, 200);
        assert.equal((await send(port, from('203.0.113.1', '/a'))).status, 200);
        const refused = await send(port, from('203.0.113.1', '/a'));
        assertTooMany(refused);
        assert.equal(refused.headers['x-seen'], '429');
        assertTooMany(await send(port, from('203.0.113.1', '/docs/swagger.json')));
        await pause(30);
        assert.deepEqual(
          finished,
          [
            200,
            200,
            429,
            429,
          ],
        );
      },
    );
  });
});

describe('rateLimit of a route', () => {
  it('replaces the limit of the server for that route, with a count of its own; false exempts it', async () => {
    await withApp(
      'rate-limit-route-1',
      { requests: 3, windowMs: minute },
      {},
      (app) => {
        app.get('/plain', context('plain'), ok);
        app.post('/login', context('login', { rateLimit: { requests: 1, windowMs: minute } }), ok);
        app.get('/health', context('health', { rateLimit: false }), ok);
      },
      async (port) => {
        const ip = '203.0.113.1';
        assert.deepEqual(
          await statuses(port, 2, from(ip, '/login', 'POST')),
          [
            200,
            429,
          ],
        );
        assert.deepEqual(await statuses(port, 10, from(ip, '/health')), new Array(10).fill(200));
        // neither of them was counted for the limit of the server
        assert.deepEqual(
          await statuses(port, 4, from(ip, '/plain')),
          [
            200,
            200,
            200,
            429,
          ],
        );
        // and the server's limit being used up does not close them
        assert.deepEqual(
          await statuses(port, 2, from(ip, '/health')),
          [
            200,
            200,
          ],
        );
        assert.equal((await send(port, from('203.0.113.2', '/login', 'POST'))).status, 200);
      },
    );
  });

  it('works without a limit of the server', async () => {
    await withApp(
      'rate-limit-route-2',
      undefined,
      {},
      (app) => {
        app.get('/free', context('free'), ok);
        app.get(
          '/limited',
          context('limited', { rateLimit: { requests: 2, windowMs: minute, perEndpoint: true } }),
          ok,
        );
      },
      async (port) => {
        assert.deepEqual(
          await statuses(port, 3, from('203.0.113.1', '/limited')),
          [
            200,
            200,
            429,
          ],
        );
        assert.deepEqual(
          await statuses(port, 5, from('203.0.113.1', '/free')),
          [
            200,
            200,
            200,
            200,
            200,
          ],
        );
        assert.deepEqual(
          await statuses(port, 5, from('203.0.113.1', '/nowhere')),
          [
            404,
            404,
            404,
            404,
            404,
          ],
        );
      },
    );
  });

  it('is checked when the server is created and when the route is defined', () => {
    assert.throws(
      () => new AladoServer(baseOptions('rate-limit-route-3', { rateLimit: { requests: 0, windowMs: 1000 } })),
      /^Error: AladoServerOptions\.rateLimit\.requests should be a whole number of requests, 1 or more$/,
    );
    assert.throws(
      () => new AladoServer(baseOptions('rate-limit-route-3', { rateLimit: { requests: 5, unit: 'minute' } })),
      /AladoServerOptions\.rateLimit\.unit is not an option: use requests, windowMs, perEndpoint/,
    );
    const app = new AladoServer(baseOptions('rate-limit-route-4'));
    assert.throws(
      () => app.get('/a', context('a', { rateLimit: { requests: 5 } }), ok),
      /^Error: Context\.rateLimit\.windowMs should be a number of milliseconds, 1 or more$/,
    );
    assert.throws(
      () => app.get('/a', context('a', { rateLimit: { requests: 5, windowMs: 1000, perEndpoint: false } }), ok),
      /Context\.rateLimit\.perEndpoint cannot be false/,
    );
    assert.doesNotThrow(() => app.get('/a', context('a', { rateLimit: { requests: 5, windowMs: 1000 } }), ok));
  });
});

describe('@rateLimit and the OpenAPI document', () => {
  const doc = defineResponse({ statusCode: 200, headers: json, body: {} });

  it('sets the limit of a method, and limited routes document their 429', async () => {
    const appId = 'rate-limit-decorator-1';
    let authenticated: number = 0;
    const bearer = {
      inputProperty: 'headers.authorization',
      outputProperty: 'auth.user',
      handler: () => {
        authenticated++;
        return { id: 1 };
      },
      error: { statusCode: 401, message: 'Unauthorized' },
    };

    class SessionController {
      @post('/login', { appId })
      @rateLimit({ requests: 2, windowMs: minute })
      @withAuth(bearer)
      @doc
      async login() {
        return { statusCode: 200, headers: json, body: {} };
      }

      @get('/health', { appId })
      @rateLimit(false)
      @doc
      async health() {
        return { statusCode: 200, headers: json, body: {} };
      }

      @get('/me', { appId })
      @doc
      async me() {
        return { statusCode: 200, headers: json, body: {} };
      }
    }

    const app: AladoServer = initializeApplication({
      serverOptions: baseOptions(appId, {
        trustProxy: true,
        rateLimit: { requests: 50, windowMs: minute },
        openApiDoc: { enable: true, route: '/docs', info: {} },
      }),
      controllers: [SessionController],
    });
    const port = await listen(app);
    try {
      const login = from('203.0.113.1', '/login', 'POST', { Authorization: 'Bearer t' });
      assert.deepEqual(
        await statuses(port, 3, login),
        [
          200,
          200,
          429,
        ],
      );
      assert.equal(authenticated, 2);
      assert.deepEqual(
        await statuses(port, 3, from('203.0.113.1', '/health')),
        [
          200,
          200,
          200,
        ],
      );

      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      const limited = { $ref: '#/components/responses/429' };
      assert.deepEqual(paths['/login'].post.responses['429'], limited, 'its own limit');
      assert.deepEqual(paths['/me'].get.responses['429'], limited, 'the limit of the server');
      assert.equal(paths['/health'].get.responses['429'], undefined, 'exempt');
      assert.deepEqual(Object.keys(paths['/health'].get.responses), ['200']);
    } finally {
      await close(app);
    }
  });

  it('is checked where it is written, once per method', () => {
    assert.throws(
      () => rateLimit({ requests: 5 } as any),
      /^Error: @rateLimit\.windowMs should be a number of milliseconds, 1 or more$/,
    );
    assert.throws(() => rateLimit(undefined as any), /@rateLimit needs a limit \(\{ requests, windowMs \}\) or false/);
    assert.throws(() => rateLimit(true as any), /@rateLimit should be false or an object/);
    assert.throws(() => {
      class TwiceController {
        @get('/twice', { appId: 'rate-limit-decorator-2', isHidden: true })
        @rateLimit(false)
        @rateLimit({ requests: 1, windowMs: 1000 })
        @doc
        async twice() {
          return { statusCode: 200 };
        }
      }
      return TwiceController;
    }, /@rateLimit is applied more than once/);
  });

  it('leaves the document as it was without a limit', async () => {
    const app = new AladoServer(
      baseOptions('rate-limit-decorator-3', { openApiDoc: { enable: true, route: '/docs', info: {} } }),
    );
    app.get(
      '/a',
      { ...context('a'), options: { allowUnknownFields: false, openApiDoc: { operationId: 'a', description: 'a' } } },
      ok,
    );
    const port = await listen(app);
    try {
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(Object.keys(paths['/a'].get.responses), ['200']);
    } finally {
      await close(app);
    }
  });
});
