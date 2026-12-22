import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

describe('a server with docs', () => {
  it("does not run Swagger UI's browser bundle in the process", async () => {
    const app = new AladoServer(
      baseOptions('fix-swagger-bundle', {
        openApiDoc: { enable: true, route: '/docs', info: { title: 'T', version: '1', description: 'd' } },
      }),
    );
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/docs' })).status, 200);
      assert.equal((await send(port, { path: '/docs/swagger-ui-bundle.js' })).status, 200);
      const loaded = Object.keys(require.cache).filter((file) => /swagger-ui-(bundle|es-bundle)/.test(file));
      assert.deepEqual(loaded, []);
    } finally {
      await close(app);
    }
  });
});
