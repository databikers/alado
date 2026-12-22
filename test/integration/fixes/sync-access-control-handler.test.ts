import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AccessControlConfig, AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

// compiled with the tests: the type has to accept a handler that is not async
const admin: AccessControlConfig<string> = {
  inputProperty: 'headers.role',
  accessControlHandler: (role: unknown): boolean => role === 'admin',
  statusCode: 403,
  message: 'Forbidden',
};

describe('a synchronous accessControlHandler', () => {
  it('compiles and decides', async () => {
    const app = new AladoServer(baseOptions('fix-sync-access-control'));
    app.get('/x', context({ accessControl: [admin] }), () => ({ statusCode: 200, body: 'ok' }));
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/x', headers: { role: 'admin' } })).status, 200);
      assert.equal((await send(port, { path: '/x', headers: { role: 'user' } })).status, 403);
    } finally {
      await close(app);
    }
  });
});
