import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, Context, validate } from '../../src';
import { baseOptions, close, listen, sendJson } from '../helpers/http';

// no `as any`: a context without allowUnknownFields must type-check and be accepted
const context: Context<any> = {
  title: 'create',
  options: { isHidden: true },
  request: {
    body: {
      name: {
        validation: {
          required: true,
          handler: validate.string().required().build(),
          error: { statusCode: 400, message: 'name should be a string' },
        },
      },
    },
  },
  response: { statusCode: 200, body: {} },
};

describe('Context.options.allowUnknownFields left out', () => {
  it('is accepted when the route is defined, and unknown fields are stripped as with false', async () => {
    const app = new AladoServer(baseOptions('allow-unknown-fields-optional-1'));
    assert.doesNotThrow(() => app.post('/items', context, (request: any) => ({ statusCode: 200, body: request.body })));
    const port = await listen(app);
    try {
      const known = await sendJson(port, 'POST', '/items', { name: 'a' });
      assert.equal(known.status, 200);
      assert.deepEqual(known.json(), { name: 'a' });
      const unknown = await sendJson(port, 'POST', '/items', { name: 'a', extra: 1 });
      assert.equal(unknown.status, 200);
      assert.deepEqual(unknown.json(), { name: 'a' });
    } finally {
      await close(app);
    }
  });

  it('is still refused when it is not a boolean', () => {
    const app = new AladoServer(baseOptions('allow-unknown-fields-optional-2'));
    for (const value of [
      'yes',
      1,
      null,
    ]) {
      assert.throws(
        () =>
          app.get(
            '/items',
            { ...context, request: {}, options: { isHidden: true, allowUnknownFields: value as any } },
            () => ({ statusCode: 200 }),
          ),
        /allowUnknownFields should be a boolean/,
      );
    }
  });
});
