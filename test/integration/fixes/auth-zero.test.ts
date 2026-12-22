import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, send, sendJson } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

const error = { statusCode: 401, message: 'Unauthorized' };

describe('authentication with the number 0', () => {
  it('0 is accepted as a user id and as a credential; false, null and an empty text refuse', async () => {
    const app = new AladoServer(baseOptions('fix-auth-zero'));
    for (const [
      path,
      result,
    ] of [
      [
        '/zero',
        0,
      ],
      [
        '/false',
        false,
      ],
      [
        '/null',
        null,
      ],
      [
        '/empty',
        '',
      ],
    ] as const) {
      app.get(
        path,
        context({
          auth: { inputProperty: 'headers.token', outputProperty: 'auth.id', handler: () => result, error },
        }),
        (req) => ({ statusCode: 200, body: req.auth }),
      );
    }
    app.post(
      '/pin',
      context({
        request: { body: { pin: { validation: { handler: validate.number().build(), error } } } },
        auth: { inputProperty: 'body.pin', outputProperty: 'auth.pin', handler: (pin: any) => ({ pin }), error },
      }),
      (req) => ({ statusCode: 200, body: req.auth }),
    );
    const port = await listen(app);
    const headers = { token: 'x' };
    try {
      assert.deepEqual((await send(port, { path: '/zero', headers })).json(), { id: 0 });
      assert.equal((await send(port, { path: '/zero' })).status, 401, 'no credential');
      for (const path of [
        '/false',
        '/null',
        '/empty',
      ]) {
        assert.equal((await send(port, { path, headers })).status, 401, path);
      }
      assert.deepEqual((await sendJson(port, 'POST', '/pin', { pin: 0 })).json(), { pin: { pin: 0 } });
      assert.equal((await sendJson(port, 'POST', '/pin', {})).status, 401);
    } finally {
      await close(app);
    }
  });
});
