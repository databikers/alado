import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineResponse, get, initializeApplication } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const response = { statusCode: 200, body: { a: 1 } };

describe('a decorated method overridden in a subclass', () => {
  it('runs the override, on the instance of the subclass', async () => {
    const appId = 'fix-overridden-method-1';
    class Base {
      @get('/list', { appId })
      @defineResponse(response)
      list() {
        return { statusCode: 200, body: 'base' };
      }
      @get('/kept', { appId })
      @defineResponse(response)
      kept() {
        return { statusCode: 200, body: `kept by ${this.name()}` };
      }
      name() {
        return 'base';
      }
    }
    class Child extends Base {
      override list() {
        return { statusCode: 200, body: `child, not ${super.list().body}` };
      }
      override name() {
        return 'child';
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [Child] });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/list' })).text, 'child, not base');
      assert.equal((await send(port, { path: '/kept' })).text, 'kept by child');
    } finally {
      await close(app);
    }
  });
});
