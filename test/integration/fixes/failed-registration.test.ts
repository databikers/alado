import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('a route whose registration failed', () => {
  it('can be registered again, and leaves nothing in the document', async () => {
    const app = new AladoServer(
      baseOptions('fix-failed-registration', {
        openApiDoc: { enable: true, route: '/docs', info: { title: 'T', version: '1', description: 'd' } },
      }),
    );
    const visible = (body: unknown) => context({ options: {}, response: { statusCode: 200, title: 'OK', body } });
    const cyclic: any = { n: 1 };
    cyclic.child = cyclic;
    const handler = () => ({ statusCode: 200, body: { n: 1 } });
    assert.throws(() => app.get('/tree', visible(cyclic), handler));
    assert.throws(() => app.get('/other', visible(cyclic), handler));
    app.get('/tree', visible({ n: 1 }), handler);
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/tree' })).status, 200);
      assert.deepEqual(Object.keys((await send(port, { path: '/docs/swagger.json' })).json().paths), ['/tree']);
    } finally {
      await close(app);
    }
  });
});
