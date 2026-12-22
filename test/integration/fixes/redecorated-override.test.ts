import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineResponse, get, initializeApplication, withAuth } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const response = { statusCode: 200, body: { a: 1 } };

describe('a route declared again in a subclass', () => {
  function classes(appId: string) {
    class Base {
      @get('/items', { appId })
      @defineResponse(response)
      list(): any {
        return { statusCode: 200, body: 'base' };
      }
    }
    class Child extends Base {
      @get('/items/', { appId })
      @withAuth({
        inputProperty: 'headers.token',
        outputProperty: 'auth.user',
        handler: (token: string) => token,
        error: { statusCode: 401, message: 'Unauthorized' },
      })
      @defineResponse(response)
      override list(): any {
        return { statusCode: 200, body: 'child' };
      }
    }
    return { Base, Child };
  }

  it('replaces the one of the base, with its own decorators', async () => {
    const appId = 'fix-redecorated-1';
    const { Child } = classes(appId);
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [Child] });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/items' })).status, 401);
      assert.equal((await send(port, { path: '/items', headers: { token: 'x' } })).text, 'child');
    } finally {
      await close(app);
    }
  });

  it('is left out when only the base is listed, and refused when both are', async () => {
    const appId = 'fix-redecorated-2';
    const { Base } = classes(appId);
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [Base] });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/items' })).text, 'base');
    } finally {
      await close(app);
    }
    const both = classes('fix-redecorated-3');
    const start = () =>
      initializeApplication({
        serverOptions: baseOptions('fix-redecorated-3'),
        controllers: [
          both.Base,
          both.Child,
        ],
      });
    assert.throws(start, /already registered/);
  });
});
