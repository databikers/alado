import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RequestAuthentication,
  controller,
  defineRequest,
  get,
  initializeApplication,
  post,
  validate,
  validateProperty,
  withAuth,
} from '../../src';
import { baseOptions, close, listen, send } from '../helpers/http';

const strategy = (name: string): RequestAuthentication => ({
  inputProperty: `headers.x-${name}`,
  outputProperty: `auth.${name}`,
  handler: (value: string) => (value === 'ok' ? name : undefined),
  error: { statusCode: 401, message: `${name} needed` },
});
const user = strategy('user');
const admin = strategy('admin');
const docs = { openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } } };

class IdDto {
  @validateProperty(validate.string().required().build())
  org: string;

  @validateProperty(validate.number().required().build())
  id: number;
}

describe('@controller', () => {
  it('gives its routes a path, authentication and tags', async () => {
    const appId = 'controller-1';
    @controller('v1//orgs/:org/users/', { auth: user, tags: ['users'] })
    class Users {
      private readonly name = 'users';

      @get('/', { appId })
      list() {
        return { statusCode: 200, body: { from: this.name } };
      }

      @get('/:id', {
        appId,
        tags: [
          'one',
          'users',
        ],
      })
      @defineRequest({ path: IdDto })
      one(req: any) {
        return { statusCode: 200, body: { path: req.path, auth: req.auth, route: req.route.path } };
      }

      @post('create', { appId })
      @withAuth(admin)
      create(req: any) {
        return { statusCode: 200, body: req.auth };
      }

      @get('/count', { appId })
      @withAuth(false)
      count() {
        return { statusCode: 200, body: { count: 1 } };
      }
    }
    class Plain {
      @get('/plain', { appId })
      plain() {
        return { statusCode: 200, body: {} };
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId, docs),
      controllers: [
        Users,
        Plain,
      ],
    });
    const port = await listen(app);
    const ok = { 'X-User': 'ok' };
    try {
      assert.deepEqual((await send(port, { path: '/v1/orgs/a/users', headers: ok })).json(), { from: 'users' });
      assert.deepEqual((await send(port, { path: '/v1/orgs/a/users' })).json(), { message: 'user needed' });
      assert.deepEqual((await send(port, { path: '/v1/orgs/a/users/5', headers: ok })).json(), {
        path: { org: 'a', id: 5 },
        auth: { user: 'user' },
        route: '/v1/orgs/:org/users/:id',
      });
      const create = { method: 'POST', path: '/v1/orgs/a/users/create' };
      assert.deepEqual((await send(port, { ...create, headers: ok })).json(), { message: 'admin needed' });
      assert.deepEqual((await send(port, { ...create, headers: { 'X-Admin': 'ok' } })).json(), { admin: 'admin' });
      assert.deepEqual((await send(port, { path: '/v1/orgs/a/users/count' })).json(), { count: 1 });
      assert.equal((await send(port, { path: '/plain' })).status, 200);
      assert.equal((await send(port, { path: '/create' })).status, 404);

      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(Object.keys(paths), [
        '/v1/orgs/{org}/users',
        '/v1/orgs/{org}/users/{id}',
        '/v1/orgs/{org}/users/create',
        '/v1/orgs/{org}/users/count',
        '/plain',
      ]);
      const one = paths['/v1/orgs/{org}/users/{id}'].get;
      assert.deepEqual(one.tags, [
        'users',
        'one',
      ]);
      assert.equal(one.operationId, 'GET /v1/orgs/:org/users/:id');
      assert.equal(one.security.length, 1);
      assert.equal(paths['/v1/orgs/{org}/users/count'].get.security, undefined);
    } finally {
      await close(app);
    }
  });

  it('takes alternatives and groups of strategies', async () => {
    const appId = 'controller-2';
    @controller('/either', {
      auth: [
        user,
        admin,
      ],
    })
    class Either {
      @get('/', { appId })
      x() {
        return { statusCode: 200, body: {} };
      }
    }
    @controller('/both', {
      auth: [
        [
          user,
          admin,
        ],
      ],
    })
    class Both {
      @get('/', { appId })
      x() {
        return { statusCode: 200, body: {} };
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId),
      controllers: [
        Either,
        Both,
      ],
    });
    const port = await listen(app);
    try {
      const status = async (path: string, headers: Record<string, string>) =>
        (await send(port, { path, headers })).status;
      assert.equal(await status('/either', { 'X-Admin': 'ok' }), 200);
      assert.equal(await status('/either', {}), 401);
      assert.equal(await status('/both', { 'X-Admin': 'ok' }), 401);
      assert.equal(await status('/both', { 'X-Admin': 'ok', 'X-User': 'ok' }), 200);
    } finally {
      await close(app);
    }
  });

  it('holds for inherited routes, and a subclass keeps the authentication of its parent', async () => {
    const appId = 'controller-3';
    @controller('/base', { auth: user, tags: ['base'] })
    abstract class Crud {
      @get('/list', { appId })
      list() {
        return { statusCode: 200, body: { from: this.constructor.name } };
      }
    }
    @controller('/orders')
    class Orders extends Crud {
      @get('/own', { appId })
      own() {
        return { statusCode: 200, body: {} };
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId, docs), controllers: [Orders] });
    const port = await listen(app);
    const headers = { 'X-User': 'ok' };
    try {
      assert.deepEqual((await send(port, { path: '/orders/list', headers })).json(), { from: 'Orders' });
      assert.equal((await send(port, { path: '/orders/list' })).status, 401);
      assert.equal((await send(port, { path: '/orders/own' })).status, 401);
      assert.equal((await send(port, { path: '/base/list', headers })).status, 404);
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(paths['/orders/own'].get.tags, ['base']);
    } finally {
      await close(app);
    }
  });

  it('is refused where it cannot work', () => {
    const apply =
      (...args: any[]) =>
      () =>
        (controller as any)(...args)(class {});
    assert.throws(apply(undefined), /needs the path/);
    assert.throws(apply('/a', { acl: [] }), /"acl" is not an option/);
    assert.throws(apply('/a', { auth: undefined }), /auth is not defined/);
    assert.throws(apply('/a', { auth: [] }), /auth is not defined/);
    assert.throws(
      apply('/a', {
        auth: [
          user,
          undefined,
        ],
      }),
      /auth is not defined/,
    );
    assert.throws(apply('/a', { tags: 'users' }), /tags should be a list/);
    class Twice {}
    controller('/a')(Twice);
    assert.throws(() => controller('/b')(Twice), { code: 'DECORATOR_REPEATED' });

    const appId = 'controller-4';
    initializeApplication({ serverOptions: baseOptions(appId), controllers: [] });
    assert.throws(() => {
      @controller('/late')
      class Late {
        @get('/x', { appId })
        x() {
          return { statusCode: 200 };
        }
      }
      return Late;
    }, /the route of x is registered already.*Import the controller before/);
  });
});
