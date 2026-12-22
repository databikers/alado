import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineResponse, get, initializeApplication } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const response = { statusCode: 200, body: { a: 1 } };

describe('one controller class in two applications', () => {
  it('has an instance of its own in each', async () => {
    const first = 'fix-two-applications-1';
    const second = 'fix-two-applications-2';
    class Controller {
      constructor(private readonly db: string) {}
      @get('/db', { appId: first })
      @get('/db', { appId: second })
      @defineResponse(response)
      read() {
        return { statusCode: 200, body: this.db };
      }
    }
    const start = (appId: string, db: string) =>
      initializeApplication({
        serverOptions: baseOptions(appId),
        controllers: [{ controller: Controller as any, options: [db] }],
      });
    const a = start(first, 'db-1');
    const b = start(second, 'db-2');
    try {
      assert.equal((await send(await listen(a), { path: '/db' })).text, 'db-1');
      assert.equal((await send(await listen(b), { path: '/db' })).text, 'db-2');
    } finally {
      await close(a);
      await close(b);
    }
  });
});
