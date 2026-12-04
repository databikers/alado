import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoConfigurationError,
  AladoServer,
  FinishedInfo,
  Request,
  Response,
  defineResponse,
  get,
  hooks,
  initializeApplication,
} from '../../src';
import { baseOptions, close, listen, send } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const doc = defineResponse({ statusCode: 200, headers: json, body: {} });

describe('@hooks', () => {
  it('gives a route its own hooks, run after the hooks of the server', async () => {
    const appId = 'hooks-decorator-1';
    const order: string[] = [];
    let finished: (value: { request: Request; info: FinishedInfo }) => void;
    const done = new Promise<{ request: Request; info: FinishedInfo }>((resolve) => (finished = resolve));

    class ReportController {
      private readonly name: string = 'reports';

      @get('/reports/:id', { appId, isHidden: true })
      @hooks({
        beforeHandler: (request: Request) => void order.push(`route beforeHandler ${request.route?.path}`),
        beforeSend: (request: Request, response: Response<any>) => {
          order.push('route beforeSend');
          response.headers = { ...response.headers, 'X-Route': 'yes' };
        },
        onFinished: (request: Request, info: FinishedInfo) => finished({ request, info }),
      })
      @doc
      async report() {
        order.push(`handler of ${this.name}`);
        return { statusCode: 200, headers: json, body: { ok: true } };
      }

      @get('/plain', { appId, isHidden: true })
      @doc
      async plain() {
        return { statusCode: 200, headers: json, body: { ok: true } };
      }
    }

    const app: AladoServer = initializeApplication({
      serverOptions: baseOptions(appId, {
        hooks: {
          beforeHandler: () => void order.push('server beforeHandler'),
          beforeSend: () => void order.push('server beforeSend'),
        },
      }),
      controllers: [ReportController],
    });
    const port = await listen(app);
    try {
      const r = await send(port, { path: '/reports/7' });
      assert.equal(r.status, 200);
      assert.equal(r.headers['x-route'], 'yes');
      assert.deepEqual(order, [
        'server beforeHandler',
        'route beforeHandler /reports/:id',
        'handler of reports',
        'server beforeSend',
        'route beforeSend',
      ]);
      const { request, info } = await done;
      assert.deepEqual(request.route, { method: 'GET', path: '/reports/:id' });
      assert.equal(info.statusCode, 200);

      // the hooks of one route are not the hooks of another
      order.length = 0;
      const plain = await send(port, { path: '/plain' });
      assert.equal(plain.headers['x-route'], undefined);
      assert.deepEqual(order, [
        'server beforeHandler',
        'server beforeSend',
      ]);
    } finally {
      await close(app);
    }
  });

  it('is checked where it is written', () => {
    assert.throws(() => hooks({ beforeHandler: 'log' as any }), /^Error: @hooks\.beforeHandler should be a function$/);
    assert.throws(
      () =>
        hooks({
          beforeSend: [
            () => undefined,
            null as any,
          ],
        }),
      /^Error: @hooks\.beforeSend\[1\] should be a function$/,
    );
    assert.throws(
      () => hooks({ onFinish: () => undefined } as any),
      /@hooks\.onFinish is not a hook: use beforeHandler, beforeSend, onFinished/,
    );
    assert.throws(
      () => hooks({ onRequest: () => undefined } as any),
      /@hooks\.onRequest is not a hook of a route: it runs before a route is known\. Set it in the server options/,
    );
    assert.throws(() => hooks([] as any), /@hooks should be an object of hooks/);
  });

  it('is applied once per method, below the HTTP method decorator', () => {
    assert.throws(
      () => {
        class TwiceController {
          @get('/twice', { appId: 'hooks-decorator-2', isHidden: true })
          @hooks({ beforeHandler: () => undefined })
          @hooks({ beforeSend: () => undefined })
          @doc
          async twice() {
            return { statusCode: 200 };
          }
        }
        return TwiceController;
      },
      (error: unknown) => error instanceof AladoConfigurationError && error.code === 'DECORATOR_REPEATED',
    );

    const appId = 'hooks-decorator-3';
    initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    assert.throws(() => {
      class AboveController {
        @hooks({ beforeHandler: () => undefined })
        @get('/above', { appId, isHidden: true })
        @doc
        async above() {
          return { statusCode: 200 };
        }
      }
      return AboveController;
    }, /@hooks on .* is applied after its route was registered/);
  });
});

describe('hooks in the options', () => {
  const context = (hooksOfRoute: unknown): any => ({
    title: 'route',
    options: { allowUnknownFields: false, isHidden: true },
    request: {},
    response: { statusCode: 200, body: {} },
    hooks: hooksOfRoute,
  });

  it('are checked when the server is created', () => {
    const server = (value: unknown) => () => new AladoServer(baseOptions('hooks-options-1', { hooks: value }));
    assert.throws(
      server('log'),
      /^Error: AladoServerOptions\.hooks should be an object of hooks: onRequest, beforeHandler, beforeSend, onFinished$/,
    );
    assert.throws(server({ onRequest: 5 }), /^Error: AladoServerOptions\.hooks\.onRequest should be a function$/);
    assert.throws(
      server({
        onFinished: [
          () => undefined,
          'x',
        ],
      }),
      /^Error: AladoServerOptions\.hooks\.onFinished\[1\] should be a function$/,
    );
    assert.throws(
      server({ afterRequest: () => undefined }),
      /AladoServerOptions\.hooks\.afterRequest is not a hook: use onRequest, beforeHandler, beforeSend, onFinished/,
    );
    assert.doesNotThrow(server({}));
    assert.doesNotThrow(server({ onRequest: [], beforeSend: undefined }));
  });

  it('are checked when a route is defined', () => {
    const app = new AladoServer(baseOptions('hooks-options-2'));
    const handler = () => ({ statusCode: 200 });
    assert.throws(
      () => app.get('/a', context({ beforeHandler: {} }), handler),
      /^Error: Context\.hooks\.beforeHandler should be a function$/,
    );
    assert.throws(
      () => app.get('/a', context({ onRequest: () => undefined }), handler),
      /Context\.hooks\.onRequest is not a hook of a route/,
    );
    assert.throws(() => app.get('/a', context(null), handler), /Context\.hooks should be an object of hooks/);
    // refused routes are not registered: the path is still free
    assert.doesNotThrow(() => app.get('/a', context({ beforeHandler: () => undefined }), handler));
  });
});
