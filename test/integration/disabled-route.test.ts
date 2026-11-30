import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoServer,
  defineRequest,
  defineResponse,
  get,
  initializeApplication,
  post,
  validateProperty,
  validate,
  withAuth,
} from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const appId = 'disabled-route';
let calls: number = 0;

class NameDto {
  @validateProperty({
    handler: validate.string().required().build(),
    error: { statusCode: 400, message: 'Invalid name' },
  })
  name: string = 'ann';
}

const refuseAll = {
  inputProperty: 'headers.authorization',
  outputProperty: 'auth.user',
  handler: async () => undefined,
  error: { statusCode: 401, message: 'Unauthorized' },
};

class ItemsController {
  @get('/items', { appId, tags: ['Item'] })
  @defineResponse({ statusCode: 200, headers: json, body: [] })
  async list() {
    return { statusCode: 200, headers: json, body: [] as any };
  }

  @post('/items', { appId, tags: ['Item'], disable: true })
  @withAuth(refuseAll)
  @defineRequest({ body: NameDto })
  @defineResponse({ statusCode: 201, headers: json, body: {} })
  async create() {
    calls++;
    return { statusCode: 201, headers: json, body: {} };
  }

  @post('/items/:id/archive', { appId, disable: true })
  @defineResponse({ statusCode: 204 })
  async archive() {
    calls++;
    return { statusCode: 204 };
  }

  // the same path and method as a disabled route: the disabled one is not there to clash with
  @get('/items/export', { appId, disable: true })
  @defineResponse({ statusCode: 200, headers: json, body: {} })
  async exportOld() {
    calls++;
    return { statusCode: 200, headers: json, body: { version: 'old' } };
  }

  @get('/items/export', { appId, disable: false })
  @defineResponse({ statusCode: 200, headers: json, body: {} })
  async exportNew() {
    return { statusCode: 200, headers: json, body: { version: 'new' } };
  }
}

describe('a route with disable: true in its HTTP decorator', () => {
  let app: AladoServer;
  let port: number;

  before(async () => {
    app = initializeApplication({
      serverOptions: baseOptions(appId, {
        openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
      }),
      controllers: [ItemsController],
    });
    port = await listen(app);
  });

  after(() => close(app));

  it('is not served, as if it were not declared: its handler and auth never run', async () => {
    // GET /items exists, so POST /items is a method the path does not allow
    assert.equal((await sendJson(port, 'POST', '/items', { name: 'ann' })).status, 405);
    // no other route on this path: not found
    assert.equal((await sendJson(port, 'POST', '/items/1/archive', {})).status, 404);
    assert.equal(calls, 0);
  });

  it('leaves the other routes of the controller working', async () => {
    assert.equal((await send(port, { path: '/items' })).status, 200);
  });

  it('frees its path for another route, and disable: false registers as usual', async () => {
    const res = await send(port, { path: '/items/export' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), { version: 'new' });
    assert.equal(calls, 0);
  });

  it('is left out of the OpenAPI document', () => {
    const paths = (app as any).router.openApiDocObject.paths;
    assert.deepEqual(Object.keys(paths['/items']), ['get']);
    assert.deepEqual(Object.keys(paths['/items/export']), ['get']);
    assert.equal(paths['/items/{id}/archive'], undefined);
  });
});
