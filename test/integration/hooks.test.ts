import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { AladoServer, FinishedInfo, Hooks, HttpError, Request, Response, validate } from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const context = (title: string, extra: Record<string, unknown> = {}): any => ({
  title,
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Finished = { request: Request; info: FinishedInfo };

/** Resolves with the first `count` onFinished calls. */
function collector(count: number = 1): {
  hook: (request: Request, info: FinishedInfo) => void;
  done: Promise<Finished[]>;
} {
  const seen: Finished[] = [];
  let resolve: (value: Finished[]) => void;
  const done = new Promise<Finished[]>((r) => (resolve = r));
  return {
    hook: (request, info) => {
      seen.push({ request, info });
      if (seen.length === count) {
        resolve(seen);
      }
    },
    done,
  };
}

async function withApp(
  appId: string,
  hooks: Hooks | undefined,
  extra: Record<string, unknown>,
  define: (app: AladoServer) => void,
  run: (port: number) => Promise<void>,
): Promise<void> {
  const app = new AladoServer(baseOptions(appId, { hooks, ...extra }));
  define(app);
  const port = await listen(app);
  try {
    await run(port);
  } finally {
    await close(app);
  }
}

describe('hooks: onRequest', () => {
  it('runs before routing with the request line, and what it leaves in state reaches the handler', async () => {
    const seen: any[] = [];
    await withApp(
      'hooks-on-request-1',
      {
        onRequest: (request) => {
          seen.push({
            method: request.method,
            url: request.url,
            ip: request.ip,
            route: request.route,
            path: request.path,
            agent: request.headers?.['user-agent'],
          });
          request.state.id = 'r-1';
        },
      },
      {},
      (app) =>
        app.get(
          '/users/:id',
          context('user', { options: { allowUnknownFields: true, isHidden: true } }),
          (request: Request) => ({
            statusCode: 200,
            headers: json,
            body: { id: request.path?.id, state: request.state, route: request.route },
          }),
        ),
      async (port) => {
        const r = await send(port, { path: '/users/7?x=1', headers: { 'User-Agent': 'test' } });
        assert.equal(r.status, 200);
        assert.deepEqual(r.json(), { id: '7', state: { id: 'r-1' }, route: { method: 'GET', path: '/users/:id' } });
        assert.deepEqual(seen, [
          { method: 'GET', url: '/users/7?x=1', ip: '127.0.0.1', route: undefined, path: {}, agent: 'test' },
        ]);
      },
    );
  });

  it('answers the request when it returns a response: any path, the docs and CORS preflights too', async () => {
    let handled: number = 0;
    await withApp(
      'hooks-on-request-2',
      {
        onRequest: [
          () => undefined,
          async (request) =>
            request.headers?.['x-blocked']
              ? { statusCode: 503, headers: json, body: { message: 'Maintenance' } }
              : null,
          () => {
            throw new Error('not reached after an answer');
          },
        ],
      },
      {
        cors: { enable: true, allowedOrigin: 'https://app.example.com' },
        openApiDoc: { enable: true, route: '/docs', info: {} },
      },
      (app) =>
        app.get(
          '/items',
          context('items', {
            options: { allowUnknownFields: false, openApiDoc: { operationId: 'items', description: 'items' } },
          }),
          () => {
            handled++;
            return { statusCode: 200, headers: json, body: {} };
          },
        ),
      async (port) => {
        const blocked = { 'X-Blocked': '1', Origin: 'https://app.example.com' };
        for (const request of [
          { path: '/items' },
          { path: '/nowhere' },
          { path: '/docs' },
          { path: '/docs/swagger.json' },
          { path: '/items', method: 'OPTIONS' },
        ]) {
          const r = await send(port, { ...request, headers: blocked });
          assert.equal(r.status, 503, `${request.method || 'GET'} ${request.path}`);
          assert.deepEqual(r.json(), { message: 'Maintenance' });
          // a browser on an allowed origin can read the answer
          assert.equal(r.headers['access-control-allow-origin'], 'https://app.example.com');
        }
        assert.equal(handled, 0);
      },
    );
  });

  it('answers with the status of an HttpError it throws, and 500 for any other error', async () => {
    const errors: Error[] = [];
    await withApp(
      'hooks-on-request-3',
      {
        onRequest: (request) => {
          if (request.url === '/limited') {
            throw new HttpError(429, 'Too Many Requests');
          }
          if (request.url === '/broken') {
            throw new Error('redis is down');
          }
          if (request.url === '/wrong') {
            return 'ok' as any;
          }
        },
      },
      { logger: { log: () => undefined, error: (e: Error) => errors.push(e) } },
      (app) => app.get('/ok', context('ok'), () => ({ statusCode: 200, headers: json, body: {} })),
      async (port) => {
        const limited = await send(port, { path: '/limited' });
        assert.equal(limited.status, 429);
        assert.deepEqual(limited.json(), { message: 'Too Many Requests' });
        assert.deepEqual(errors, [], 'a 4xx is logged in verbose mode only');
        const broken = await send(port, { path: '/broken' });
        assert.equal(broken.status, 500);
        assert.deepEqual(broken.json(), { message: 'Internal Server Error' });
        assert.equal(errors.pop()?.message, 'redis is down');
        const wrong = await send(port, { path: '/wrong' });
        assert.equal(wrong.status, 500);
        assert.equal(
          errors.pop()?.message,
          'An onRequest hook of GET /wrong returned string instead of a response ({ statusCode, headers?, body? })',
        );
        assert.equal((await send(port, { path: '/ok' })).status, 200);
      },
    );
  });
});

describe('hooks: beforeHandler', () => {
  it('runs after authentication and validation, the server hooks before the route hooks, each list in order', async () => {
    const order: string[] = [];
    let handled: number = 0;
    const auth = {
      inputProperty: 'headers.authorization',
      outputProperty: 'auth.user',
      handler: (value: string) => (value === 'Bearer good' ? { id: 5 } : undefined),
      error: { statusCode: 401, message: 'Unauthorized' },
    };
    await withApp(
      'hooks-before-handler-1',
      {
        beforeHandler: [
          (request) => void order.push(`server-1 user=${request.auth?.user?.id} name=${request.body?.name}`),
          () => void order.push('server-2'),
        ],
      },
      {},
      (app) =>
        app.post(
          '/items',
          context('create', {
            auth,
            request: {
              body: {
                name: {
                  validation: {
                    required: true,
                    handler: validate.string().required().build(),
                    error: { statusCode: 400, message: 'name should be a string' },
                  },
                },
              },
            },
            hooks: {
              beforeHandler: [
                async () => {
                  await pause(5);
                  order.push('route-1');
                },
                (request: Request) => {
                  order.push('route-2');
                  return request.body?.name === 'cached'
                    ? { statusCode: 200, headers: json, body: { from: 'hook' } }
                    : undefined;
                },
              ],
            },
          }),
          () => {
            handled++;
            return { statusCode: 201, headers: json, body: { from: 'handler' } };
          },
        ),
      async (port) => {
        const good = { Authorization: 'Bearer good' };
        const created = await sendJson(port, 'POST', '/items', { name: 'a' }, good);
        assert.equal(created.status, 201);
        assert.deepEqual(order, [
          'server-1 user=5 name=a',
          'server-2',
          'route-1',
          'route-2',
        ]);
        assert.equal(handled, 1);

        // a response from a hook answers the request: the handler is not called
        const cached = await sendJson(port, 'POST', '/items', { name: 'cached' }, good);
        assert.equal(cached.status, 200);
        assert.deepEqual(cached.json(), { from: 'hook' });
        assert.equal(handled, 1);

        // refused before the hooks: they do not run
        order.length = 0;
        assert.equal(
          (await sendJson(port, 'POST', '/items', { name: 'a' }, { Authorization: 'Bearer bad' })).status,
          401,
        );
        assert.equal((await sendJson(port, 'POST', '/items', { name: 5 }, good)).status, 400);
        assert.deepEqual(order, []);
      },
    );
  });

  it('is covered by handlerTimeoutMs together with the handler', async () => {
    const errors: Error[] = [];
    await withApp(
      'hooks-before-handler-2',
      undefined,
      { handlerTimeoutMs: 100, logger: { log: () => undefined, error: (e: Error) => errors.push(e) } },
      (app) => {
        app.get('/slow-hook', context('slow-hook', { hooks: { beforeHandler: () => pause(600) } }), () => ({
          statusCode: 200,
        }));
        app.get(
          '/throwing-hook',
          context('throwing-hook', {
            hooks: {
              beforeHandler: () => {
                throw new HttpError(409, 'Conflict');
              },
            },
          }),
          () => ({ statusCode: 200 }),
        );
      },
      async (port) => {
        const slow = await send(port, { path: '/slow-hook' });
        assert.equal(slow.status, 503);
        assert.match(errors[0].message, /^Handler of GET \/slow-hook did not answer within 100 ms$/);
        const thrown = await send(port, { path: '/throwing-hook' });
        assert.equal(thrown.status, 409);
        assert.deepEqual(thrown.json(), { message: 'Conflict' });
      },
    );
  });
});

describe('hooks: beforeSend', () => {
  it('changes the response of a handler and of every error, the server hooks before the route hooks', async () => {
    const shared: Response<any> = {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { ok: true },
    };
    const auth = {
      inputProperty: 'headers.authorization',
      outputProperty: 'auth.user',
      handler: (value: string) => (value ? { id: 1 } : undefined),
      error: { statusCode: 401, message: 'Unauthorized' },
    };
    await withApp(
      'hooks-before-send-1',
      {
        onRequest: (request) => void (request.state.id = 'r-9'),
        beforeSend: (request, response) => {
          response.headers = { ...response.headers, 'X-Request-Id': request.state.id, 'X-Order': 'server' };
        },
      },
      {},
      (app) => {
        app.get('/shared', context('shared'), () => shared);
        app.get(
          '/route',
          context('route', {
            hooks: {
              beforeSend: (request: Request, response: Response<any>) => {
                response.headers = { ...response.headers, 'X-Order': `${response.headers?.['X-Order']},route` };
                response.body = { ...response.body, route: request.route?.path };
              },
            },
          }),
          () => ({ statusCode: 200, headers: json, body: { ok: true } }),
        );
        app.get('/private', context('private', { auth }), () => ({ statusCode: 200, headers: json, body: {} }));
        app.get('/throws', context('throws'), () => {
          throw new HttpError(422, 'Unprocessable');
        });
        app.post('/only-post', context('only-post'), () => ({ statusCode: 200, headers: json, body: {} }));
      },
      async (port) => {
        const first = await send(port, { path: '/shared' });
        assert.equal(first.status, 200);
        assert.equal(first.headers['x-request-id'], 'r-9');
        // the hook got a copy: the object the handler returns for every request is as it was
        assert.deepEqual(shared, {
          statusCode: 200,
          headers: { 'Content-Type': 'application/json' },
          body: { ok: true },
        });

        const route = await send(port, { path: '/route' });
        assert.equal(route.headers['x-order'], 'server,route');
        assert.deepEqual(route.json(), { ok: true, route: '/route' });

        for (const [
          request,
          status,
        ] of [
          [
            { path: '/nowhere' },
            404,
          ],
          [
            { path: '/only-post' },
            405,
          ],
          [
            { path: '/private' },
            401,
          ],
          [
            { path: '/throws' },
            422,
          ],
        ] as const) {
          const r = await send(port, request);
          assert.equal(r.status, status, request.path);
          assert.equal(r.headers['x-request-id'], 'r-9', request.path);
          assert.equal(typeof r.json().message, 'string');
        }
        assert.equal((await send(port, { path: '/only-post' })).headers.allow, 'POST');
      },
    );
  });

  it('may replace the response, and a failing hook is answered with 500 without running the hooks again', async () => {
    const errors: Error[] = [];
    let calls: number = 0;
    let dropped: Readable | undefined;
    await withApp(
      'hooks-before-send-2',
      {
        beforeSend: (request, response) => {
          calls++;
          if (request.url === '/replace') {
            return { statusCode: 202, headers: json, body: { was: response.statusCode } };
          }
          if (request.url === '/fails') {
            throw new Error('envelope failed');
          }
          if (request.url === '/bad-header') {
            response.headers = { ...response.headers, 'X-Bad': 'a\nb' };
          }
        },
      },
      { logger: { log: () => undefined, error: (e: Error) => errors.push(e) } },
      (app) => {
        app.get('/replace', context('replace'), () => {
          dropped = Readable.from(['never sent']);
          return { statusCode: 200, body: dropped as any };
        });
        app.get('/fails', context('fails'), () => ({ statusCode: 200, headers: json, body: {} }));
        app.get('/bad-header', context('bad-header'), () => ({ statusCode: 200, headers: json, body: {} }));
      },
      async (port) => {
        const replaced = await send(port, { path: '/replace' });
        assert.equal(replaced.status, 202);
        assert.deepEqual(replaced.json(), { was: 200 });
        assert.equal(dropped?.destroyed, true, 'the stream that is not sent is closed');

        calls = 0;
        const failed = await send(port, { path: '/fails' });
        assert.equal(failed.status, 500);
        assert.deepEqual(failed.json(), { message: 'Internal Server Error' });
        assert.equal(errors.pop()?.message, 'envelope failed');
        assert.equal(calls, 1);

        calls = 0;
        const bad = await send(port, { path: '/bad-header' });
        assert.equal(bad.status, 500);
        assert.equal((errors.pop() as any)?.code, 'ERR_INVALID_CHAR');
        assert.equal(calls, 1);
      },
    );
  });
});

describe('hooks: onFinished', () => {
  it('is called for every request with the status, the duration and the matched route', async () => {
    const { hook, done } = collector(6);
    await withApp(
      'hooks-on-finished-1',
      { onRequest: (request) => void (request.state.id = request.url), onFinished: hook },
      {
        handlerTimeoutMs: 100,
        logger: { log: () => undefined, error: () => undefined },
        openApiDoc: { enable: true, route: '/docs', info: {} },
      },
      (app) => {
        const documented = {
          options: { allowUnknownFields: false, openApiDoc: { operationId: 'x', description: 'x' } },
        };
        app.get('/users/:id', context('user', documented), async () => {
          await pause(30);
          return { statusCode: 200, headers: json, body: {} };
        });
        app.post(
          '/users',
          context('create', {
            options: { allowUnknownFields: false, openApiDoc: { operationId: 'y', description: 'y' } },
          }),
          () => ({ statusCode: 201 }),
        );
        app.get(
          '/slow',
          context('slow', {
            options: { allowUnknownFields: false, openApiDoc: { operationId: 'z', description: 'z' } },
          }),
          async () => {
            await pause(400);
            return { statusCode: 200 };
          },
        );
      },
      async (port) => {
        await send(port, { path: '/users/7' });
        await send(port, { path: '/nowhere' });
        await send(port, { path: '/users', method: 'DELETE' });
        await send(port, { path: '/docs/swagger.json' });
        await send(port, { path: '/slow' });
        await send(port, { path: '/users/7', method: 'HEAD' });
        const seen = await done;
        assert.deepEqual(
          seen.map(({ request, info }) => [
            request.state.id,
            request.method,
            request.route?.path,
            info.statusCode,
            info.aborted,
          ]),
          [
            [
              '/users/7',
              'GET',
              '/users/:id',
              200,
              false,
            ],
            [
              '/nowhere',
              'GET',
              undefined,
              404,
              false,
            ],
            [
              '/users',
              'DELETE',
              undefined,
              405,
              false,
            ],
            [
              '/docs/swagger.json',
              'GET',
              undefined,
              200,
              false,
            ],
            [
              '/slow',
              'GET',
              '/slow',
              503,
              false,
            ],
            // HEAD answered by the GET route
            [
              '/users/7',
              'HEAD',
              '/users/:id',
              200,
              false,
            ],
          ],
        );
        assert.deepEqual(seen[0].request.route, { method: 'GET', path: '/users/:id' });
        assert.ok(
          seen[0].info.durationMs >= 25 && seen[0].info.durationMs < 2000,
          `durationMs ${seen[0].info.durationMs}`,
        );
        assert.ok(seen[1].info.durationMs >= 0 && seen[1].info.durationMs < 1000);
      },
    );
  });

  it('reports a client that left before the response as aborted', async () => {
    const { hook, done } = collector();
    await withApp(
      'hooks-on-finished-2',
      undefined,
      {},
      (app) =>
        app.get('/slow', context('slow', { hooks: { onFinished: hook } }), async () => {
          await pause(300);
          return { statusCode: 200, headers: json, body: {} };
        }),
      async (port) => {
        const request = http.get({ host: '127.0.0.1', port, path: '/slow', agent: false });
        request.on('error', () => undefined);
        await pause(80);
        request.destroy();
        const [{ info, request: seen }] = await done;
        assert.equal(info.aborted, true);
        assert.equal(info.statusCode, 0);
        assert.equal(seen.route?.path, '/slow');
      },
    );
  });

  it('runs the server hooks before the route hooks, is not awaited, and a failing one is only logged', async () => {
    const errors: Error[] = [];
    const order: string[] = [];
    const { hook, done } = collector();
    await withApp(
      'hooks-on-finished-3',
      {
        onFinished: [
          () => {
            order.push('server-1');
            throw new Error('metrics are down');
          },
          async () => {
            order.push('server-2');
            await pause(5);
            throw new Error('log shipping failed');
          },
          () => pause(2000),
        ],
      },
      { logger: { log: () => undefined, error: (e: Error) => errors.push(e) } },
      (app) =>
        app.get(
          '/ok',
          context('ok', {
            hooks: {
              onFinished: [
                () => void order.push('route-1'),
                hook,
              ],
            },
          }),
          () => ({ statusCode: 200, headers: json, body: { ok: true } }),
        ),
      async (port) => {
        const from = Date.now();
        const r = await send(port, { path: '/ok' });
        assert.equal(r.status, 200);
        assert.deepEqual(r.json(), { ok: true });
        await done;
        assert.ok(Date.now() - from < 1500, 'the response does not wait for the hooks');
        await pause(30);
        assert.deepEqual(order, [
          'server-1',
          'server-2',
          'route-1',
        ]);
        assert.deepEqual(
          errors.map((e) => e.message),
          [
            'metrics are down',
            'log shipping failed',
          ],
        );
      },
    );
  });
});

describe('hooks: none', () => {
  it('leaves requests as they were, with an empty state and the route', async () => {
    await withApp(
      'hooks-none',
      undefined,
      {},
      (app) => {
        app.get('/', context('root'), (request: Request) => ({
          statusCode: 200,
          headers: json,
          body: { state: request.state, route: request.route },
        }));
        app.get('/a/:b/c', context('abc'), (request: Request) => ({
          statusCode: 200,
          headers: json,
          body: { state: request.state, route: request.route },
        }));
      },
      async (port) => {
        assert.deepEqual((await send(port, { path: '/' })).json(), { state: {}, route: { method: 'GET', path: '/' } });
        assert.deepEqual((await send(port, { path: '/a/1/c/' })).json(), {
          state: {},
          route: { method: 'GET', path: '/a/:b/c' },
        });
      },
    );
  });
});
