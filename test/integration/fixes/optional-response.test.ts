import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoServer,
  defineRequest,
  defineResponse,
  get,
  initializeApplication,
  post,
  validate,
  validateProperty,
} from '../../../src';
import { baseOptions, close, listen, send, sendJson } from '../../helpers/http';

const docs = { openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } } };

class NameDto {
  @validateProperty({
    handler: validate.string().required().build(),
    error: { statusCode: 400, message: 'bad name' },
  })
  name: string;
}

describe('a route without @defineResponse', () => {
  for (const extra of [
    {},
    docs,
  ]) {
    it(`works with the docs ${'openApiDoc' in extra ? 'on' : 'off'}`, async () => {
      const appId = `fix-optional-response-${'openApiDoc' in extra}`;
      class C {
        @get('/plain', { appId })
        async plain() {
          return { statusCode: 200, body: { any: 'field' } };
        }

        @post('/named', { appId })
        @defineRequest({ body: NameDto })
        async named(req: any) {
          return { statusCode: 201, body: req.body };
        }
      }
      const app = initializeApplication({ serverOptions: baseOptions(appId, extra), controllers: [C] });
      const port = await listen(app);
      try {
        assert.deepEqual((await send(port, { path: '/plain' })).json(), { any: 'field' });
        assert.equal((await sendJson(port, 'POST', '/named', { name: 'a' })).status, 201);
        assert.equal((await sendJson(port, 'POST', '/named', {})).status, 400);
        if ('openApiDoc' in extra) {
          const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
          assert.deepEqual(paths['/plain'].get.responses, { default: { description: 'Not documented' } });
          // the errors alado answers with are documented all the same
          assert.deepEqual(Object.keys(paths['/named'].post.responses), [
            '400',
            'default',
          ]);
        }
      } finally {
        await close(app);
      }
    });
  }

  it('is a context without response too', async () => {
    const app = new AladoServer(baseOptions('fix-optional-response-context'));
    app.get('/x', { title: 'x' }, () => ({ statusCode: 204 }));
    const port = await listen(app);
    assert.equal((await send(port, { path: '/x' })).status, 204);
    await close(app);
  });

  it('a declared response is still checked, and the error names the route and the decorator', () => {
    const appId = 'fix-optional-response-invalid';
    class C {
      @get('/broken', { appId })
      @defineResponse({ statusCode: 200 })
      broken() {
        return { statusCode: 200 };
      }
    }
    assert.throws(
      () => initializeApplication({ serverOptions: baseOptions(appId), controllers: [C] }),
      /GET \/broken \(@defineResponse or Context\.response\): Response\.body should be defined/,
    );
    const app = new AladoServer(baseOptions('fix-optional-response-null'));
    assert.throws(() => app.get('/n', { title: 'x', response: null } as any, () => ({ statusCode: 200 })), /GET \/n/);
  });
});
