import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoConfigurationError,
  RequestAuthentication,
  accessControl,
  defineRequest,
  defineResponse,
  get,
  initializeApplication,
  post,
  validateProperty,
  withAuth,
} from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };

describe('decorator registry', () => {
  it('registers routes declared before initializeApplication (deferred registration)', async () => {
    const appId = 'deco-deferred';
    class LateController {
      @get('/late', { appId })
      @defineResponse({ statusCode: 200, headers: json, body: { ok: true } })
      async late() {
        return { statusCode: 200, headers: json, body: { ok: true } };
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [LateController] });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/late' })).status, 200);
    } finally {
      await close(app);
    }
  });

  it('registers routes declared after initializeApplication (immediate registration)', async () => {
    const appId = 'deco-immediate';
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    class EarlyAppController {
      @get('/early', { appId })
      @defineResponse({ statusCode: 200, headers: json, body: { ok: true } })
      async early() {
        return { statusCode: 200, headers: json, body: { ok: true } };
      }
    }
    void EarlyAppController;
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/early' })).status, 200);
    } finally {
      await close(app);
    }
  });

  it('throws at startup when a route has no @defineResponse', () => {
    const appId = 'deco-no-response';
    class MissingResponseController {
      @get('/x', { appId })
      async x() {
        return { statusCode: 200, headers: json, body: {} };
      }
    }
    assert.throws(() =>
      initializeApplication({ serverOptions: baseOptions(appId), controllers: [MissingResponseController] }),
    );
  });

  it('accepts a controller class however its source is printed (minified, anonymous)', () => {
    for (const source of [
      'class{}',
      'class extends Object{}',
      'class A{}',
    ]) {
      const controller = new Function(`return (${source})`)();
      initializeApplication({
        serverOptions: baseOptions(`deco-minified-${source.length}`),
        controllers: [controller],
      });
    }
    assert.throws(
      () => initializeApplication({ serverOptions: baseOptions('deco-not-a-class'), controllers: [(() => 1) as any] }),
      /Input must be a class/,
    );
  });

  it('keeps DTOs with the same class name in different modules separate', async () => {
    const appId = 'deco-collision';
    const makeOrdersDto = () => {
      class CreateDto {
        @validateProperty({
          required: true,
          handler: (v: unknown) => typeof v === 'number',
          error: { statusCode: 400, message: 'qty' },
        })
        qty: number = 1;
      }
      return CreateDto;
    };
    const makeUsersDto = () => {
      class CreateDto {
        @validateProperty({
          required: true,
          handler: (v: unknown) => typeof v === 'string',
          error: { statusCode: 400, message: 'email' },
        })
        email: string = 'a@b.co';
      }
      return CreateDto;
    };
    const OrdersDto = makeOrdersDto();
    const UsersDto = makeUsersDto();
    assert.equal(OrdersDto.name, UsersDto.name);

    class OrdersCtl {
      @post('/orders', { appId })
      @defineRequest({ body: OrdersDto })
      @defineResponse({ statusCode: 200, headers: json, body: { ok: true } })
      async create(req: any) {
        return { statusCode: 200, headers: json, body: req.body };
      }
    }
    class UsersCtl {
      @post('/users', { appId })
      @defineRequest({ body: UsersDto })
      @defineResponse({ statusCode: 200, headers: json, body: { ok: true } })
      async create(req: any) {
        return { statusCode: 200, headers: json, body: req.body };
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId),
      controllers: [
        OrdersCtl,
        UsersCtl,
      ],
    });
    const port = await listen(app);
    try {
      const orders = await sendJson(port, 'POST', '/orders', { qty: 2, email: 'x' });
      assert.equal(orders.status, 200, orders.text);
      assert.deepEqual(orders.json(), { qty: 2 });
      const users = await sendJson(port, 'POST', '/users', { email: 'a@b.co', qty: 2 });
      assert.equal(users.status, 200, users.text);
      assert.deepEqual(users.json(), { email: 'a@b.co' });
      assert.equal((await sendJson(port, 'POST', '/users', { qty: 2 })).status, 400);
    } finally {
      await close(app);
    }
  });

  it('keeps same-named controllers with the same method name separate', async () => {
    const appId = 'deco-collision-ctl';
    const makeController = (path: string, status: number) => {
      class ItemsController {
        @get(path, { appId })
        @defineResponse({ statusCode: status, headers: json, body: { path } })
        async list() {
          return { statusCode: status, headers: json, body: { path } };
        }
      }
      return ItemsController;
    };
    const A = makeController('/a', 200);
    const B = makeController('/b', 201);
    const app = initializeApplication({
      serverOptions: baseOptions(appId),
      controllers: [
        A,
        B,
      ],
    });
    const port = await listen(app);
    try {
      const a = await send(port, { path: '/a' });
      const b = await send(port, { path: '/b' });
      assert.deepEqual(
        [
          a.status,
          a.json(),
        ],
        [
          200,
          { path: '/a' },
        ],
      );
      assert.deepEqual(
        [
          b.status,
          b.json(),
        ],
        [
          201,
          { path: '/b' },
        ],
      );
    } finally {
      await close(app);
    }
  });
});

describe('decorator order with an existing application', () => {
  const bearer: RequestAuthentication = {
    inputProperty: 'headers.authorization',
    outputProperty: 'auth.user',
    required: true,
    handler: async (token: string) => (token === 'secret' ? { id: 1 } : null),
    error: { statusCode: 401, message: 'Unauthorized' },
  };
  const ok = { statusCode: 200, headers: json, body: { ok: true } };

  it('enforces @withAuth placed below the HTTP decorator', async () => {
    const appId = 'deco-order-auth-below';
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    class AdminController {
      @get('/admin', { appId })
      @withAuth(bearer)
      @defineResponse(ok)
      async admin() {
        return ok;
      }
    }
    void AdminController;
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/admin' })).status, 401);
      assert.equal((await send(port, { path: '/admin', headers: { Authorization: 'secret' } })).status, 200);
    } finally {
      await close(app);
    }
  });

  it('refuses @withAuth placed above the HTTP decorator instead of dropping it', () => {
    const appId = 'deco-order-auth-above';
    initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    assert.throws(() => {
      class AdminController {
        @withAuth(bearer)
        @get('/admin', { appId })
        @defineResponse(ok)
        async admin() {
          return ok;
        }
      }
      void AdminController;
    }, /@withAuth on .*\.admin is applied after its route was registered/);
  });

  it('refuses @accessControl placed above the HTTP decorator', () => {
    const appId = 'deco-order-access-above';
    initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    assert.throws(() => {
      class AdminController {
        @accessControl([{ inputProperty: 'auth.user.id', expectedValue: 1, statusCode: 403, message: 'Forbidden' }])
        @get('/admin', { appId })
        @defineResponse(ok)
        async admin() {
          return ok;
        }
      }
      void AdminController;
    }, /@accessControl on .*\.admin is applied after its route was registered/);
  });

  it('keeps @withAuth placed above the HTTP decorator when registration is deferred', async () => {
    const appId = 'deco-order-auth-deferred';
    class AdminController {
      @withAuth(bearer)
      @get('/admin', { appId })
      @defineResponse(ok)
      async admin() {
        return ok;
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [AdminController] });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/admin' })).status, 401);
    } finally {
      await close(app);
    }
  });
});

describe('decorator registration order and conflicts', () => {
  const ok = { statusCode: 200, headers: json, body: { ok: true } };

  it('registers routes in declaration order', async () => {
    const appId = 'deco-order-fifo';
    class OrderController {
      @get('/first', { appId })
      @defineResponse(ok)
      async first() {
        return ok;
      }

      @get('/second', { appId })
      @defineResponse(ok)
      async second() {
        return ok;
      }

      @get('/third', { appId })
      @defineResponse(ok)
      async third() {
        return ok;
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId, { openApiDoc: { enable: true, route: '/docs', info: {} } }),
      controllers: [OrderController],
    });
    const port = await listen(app);
    try {
      const paths = Object.keys((await send(port, { path: '/docs/swagger.json' })).json().paths);
      assert.deepEqual(paths, [
        '/first',
        '/second',
        '/third',
      ]);
    } finally {
      await close(app);
    }
  });

  it('refuses two decorated routes of the same method and path', () => {
    const appId = 'deco-conflict';
    class ConflictController {
      @get('/users/:id', { appId })
      @defineResponse(ok)
      async one() {
        return ok;
      }

      @get('/users/:userId', { appId })
      @defineResponse(ok)
      async other() {
        return ok;
      }
    }
    assert.throws(
      () => initializeApplication({ serverOptions: baseOptions(appId), controllers: [ConflictController] }),
      (e: any) => e instanceof AladoConfigurationError && e.code === 'ROUTE_ALREADY_REGISTERED',
    );
  });
});

describe('method decorators applied twice on one method', () => {
  const ok = { statusCode: 200, headers: json, body: { ok: true } };
  const bearer: RequestAuthentication = {
    inputProperty: 'headers.authorization',
    outputProperty: 'auth.user',
    handler: async (token: string) => (token === 'secret' ? { id: 1 } : null),
    error: { statusCode: 401, message: 'Unauthorized' },
  };
  const rule = (role: string) => ({
    inputProperty: 'headers.x-role',
    expectedValue: role,
    statusCode: 403,
    message: `Needs ${role}`,
  });
  class Dto {
    @validateProperty({
      required: true,
      handler: (v: unknown) => typeof v === 'string',
      error: { statusCode: 400, message: 'name' },
    })
    name: string = '';
  }

  const repeated = (decorator: string, define: () => unknown) => {
    assert.throws(define, (e: any) => {
      assert.ok(e instanceof AladoConfigurationError);
      assert.equal(e.code, 'DECORATOR_REPEATED');
      assert.match(e.message, new RegExp(`@${decorator} is applied more than once on .*\\.handle`));
      return true;
    });
  };

  it('refuses two @withAuth instead of keeping one of them', () => {
    repeated('withAuth', () => {
      class C {
        @get('/auth-twice', { appId: 'deco-twice-auth' })
        @defineResponse(ok)
        @withAuth(bearer)
        @withAuth({ ...bearer, inputProperty: 'headers.x-api-key' })
        async handle() {
          return ok;
        }
      }
      return C;
    });
  });

  it('refuses two @accessControl instead of dropping the rules of one', () => {
    repeated('accessControl', () => {
      class C {
        @get('/access-twice', { appId: 'deco-twice-access' })
        @defineResponse(ok)
        @accessControl([rule('admin')])
        @accessControl([rule('owner')])
        async handle() {
          return ok;
        }
      }
      return C;
    });
  });

  it('refuses two @defineRequest and two @defineResponse', () => {
    repeated('defineRequest', () => {
      class C {
        @post('/request-twice', { appId: 'deco-twice-request' })
        @defineResponse(ok)
        @defineRequest({ body: Dto })
        @defineRequest({ query: Dto })
        async handle() {
          return ok;
        }
      }
      return C;
    });
    repeated('defineResponse', () => {
      class C {
        @get('/response-twice', { appId: 'deco-twice-response' })
        @defineResponse(ok)
        @defineResponse({ ...ok, statusCode: 201 })
        async handle() {
          return ok;
        }
      }
      return C;
    });
  });

  it('still allows the same decorator on different methods and an override in a subclass', async () => {
    const appId = 'deco-twice-allowed';
    class Base {
      @get('/base', { appId })
      @defineResponse(ok)
      @accessControl([rule('admin')])
      async handle() {
        return ok;
      }
    }
    class Child extends Base {
      @get('/child', { appId })
      @defineResponse(ok)
      @accessControl([rule('owner')])
      async handle() {
        return ok;
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId),
      controllers: [
        Base,
        Child,
      ],
    });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/base', headers: { 'x-role': 'admin' } })).status, 200);
      assert.equal((await send(port, { path: '/child', headers: { 'x-role': 'admin' } })).status, 403);
      assert.equal((await send(port, { path: '/child', headers: { 'x-role': 'owner' } })).status, 200);
    } finally {
      await close(app);
    }
  });

  it('keeps two HTTP decorators on one handler: both routes get the full configuration', async () => {
    const appId = 'deco-twice-http';
    class C {
      @post('/a', { appId })
      @post('/b/c', { appId })
      @withAuth(bearer)
      @defineRequest({ body: Dto })
      @defineResponse(ok)
      async handle() {
        return ok;
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [C] });
    const port = await listen(app);
    try {
      for (const path of [
        '/a',
        '/b/c',
      ]) {
        assert.equal((await sendJson(port, 'POST', path, { name: 'x' })).status, 401);
        assert.equal((await sendJson(port, 'POST', path, { name: 1 }, { Authorization: 'secret' })).status, 400);
        assert.equal((await sendJson(port, 'POST', path, { name: 'x' }, { Authorization: 'secret' })).status, 200);
      }
    } finally {
      await close(app);
    }
  });
});
