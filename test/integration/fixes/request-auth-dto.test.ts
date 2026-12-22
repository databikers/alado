import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('validators declared for request.auth', () => {
  it('check what the auth handler wrote, and leave its other fields alone', async () => {
    const app = new AladoServer(baseOptions('fix-request-auth-dto'));
    const role = {
      validation: {
        handler: validate.string().enum('admin').required().build(),
        error: { statusCode: 403, message: 'Admins only' },
      },
    };
    app.get(
      '/x',
      context({
        request: { auth: { role } },
        auth: {
          inputProperty: 'headers.token',
          outputProperty: 'auth',
          handler: (token: string) => ({ role: token, id: 7 }),
          error: { statusCode: 401, message: 'Unauthorized' },
        },
      }),
      (req) => ({ statusCode: 200, body: req.auth }),
    );
    assert.throws(
      () => app.get('/y', context({ request: { auth: { role: {} } } }), () => ({ statusCode: 200 })),
      /Request field auth\.role has no validator/,
    );
    const port = await listen(app);
    try {
      const guest = await send(port, { path: '/x', headers: { token: 'guest' } });
      assert.equal(guest.status, 403);
      assert.deepEqual(guest.json(), { message: 'Admins only' });
      const admin = await send(port, { path: '/x', headers: { token: 'admin' } });
      assert.deepEqual(admin.json(), { role: 'admin', id: 7 });
    } finally {
      await close(app);
    }
  });
});
