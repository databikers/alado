import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineResponse, get, initializeApplication } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const response = { statusCode: 200, body: { a: 1 } };

describe('two controllers that extend one base with routes', () => {
  const start = (appId: string, controllers: any[], lines: string[]) =>
    initializeApplication({
      serverOptions: baseOptions(appId, { logger: { log: (line: string) => lines.push(line), error() {} } }),
      controllers,
    });

  it('is reported: only the last one listed answers them', async () => {
    const appId = 'fix-shared-base-1';
    class BaseController {
      @get('/name', { appId })
      @defineResponse(response)
      name() {
        return { statusCode: 200, body: this.constructor.name };
      }
    }
    class Users extends BaseController {}
    class Orders extends BaseController {}
    const lines: string[] = [];
    const app = start(
      appId,
      [
        Users,
        Orders,
      ],
      lines,
    );
    assert.equal(lines.length, 1);
    assert.match(lines[0], /Users and Orders both extend BaseController.*Orders answers them/);
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/name' })).text, 'Orders');
    } finally {
      await close(app);
    }
  });

  it('is not reported for a base without routes', () => {
    class Plain {}
    class A extends Plain {}
    class B extends Plain {}
    const lines: string[] = [];
    start(
      'fix-shared-base-2',
      [
        A,
        B,
      ],
      lines,
    );
    assert.deepEqual(lines, []);
  });
});
