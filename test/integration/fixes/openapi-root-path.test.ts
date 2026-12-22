import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (): any => ({
  title: 't',
  options: { allowUnknownFields: false, openApiDoc: { operationId: 'op', description: 'd' } },
  request: {},
  response: { statusCode: 200, body: { a: 1 } },
});
const ok = () => ({ statusCode: 200, body: { a: 1 } });

describe('paths of the OpenAPI document', () => {
  it('names the root "/" and leaves out trailing and doubled slashes, also under a rate limit', async () => {
    const app = new AladoServer(
      baseOptions('fix-openapi-root-1', {
        openApiDoc: { enable: true, route: '/docs', info: { title: 'T', version: '1' } },
        // with a limit these registrations threw "Cannot read properties of undefined"
        rateLimit: { requests: 100, windowMs: 1000 },
      }),
    );
    app.get('/', context(), ok);
    app.get('/users/', context(), ok);
    app.get('//orders//:id', context(), ok);
    app.get('items', context(), ok);
    const port = await listen(app);
    try {
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(Object.keys(paths), [
        '/',
        '/users',
        '/orders/{id}',
        '/items',
      ]);
      assert.ok(paths['/'].get.responses['429']);
      assert.equal((await send(port, { path: '/' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
