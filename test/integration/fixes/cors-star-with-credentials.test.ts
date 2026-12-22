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

describe("cors '*' headers with allowedCredentials", () => {
  const start = async (appId: string, allowedCredentials: boolean) => {
    const app = new AladoServer(
      baseOptions(appId, {
        cors: { enable: true, allowedCredentials, allowedHeaders: ['*'], exposeHeaders: ['*'] },
      }),
    );
    app.get('/x', context(), () => ({ statusCode: 200, headers: { 'X-Total': '5' }, body: { a: 1 } }));
    return { app, port: await listen(app) };
  };
  const preflight = {
    method: 'OPTIONS',
    path: '/x',
    headers: {
      Origin: 'https://app.example.com',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,x-foo',
    },
  };
  const get = { path: '/x', headers: { Origin: 'https://app.example.com' } };

  it("the headers are named, as browsers do not read '*' there", async () => {
    const { app, port } = await start('fix-cors-star-1', true);
    try {
      const allowed = await send(port, preflight);
      assert.equal(allowed.headers['access-control-allow-headers'], 'authorization, x-foo');
      assert.match(allowed.headers.vary as string, /Access-Control-Request-Headers/);
      assert.match(allowed.headers.vary as string, /Origin/);
      const exposed = String((await send(port, get)).headers['access-control-expose-headers']).split(', ');
      assert.ok(exposed.includes('X-Total'));
      assert.ok(!exposed.includes('*'));
    } finally {
      await close(app);
    }
  });

  it("without credentials '*' is sent as it is", async () => {
    const { app, port } = await start('fix-cors-star-2', false);
    try {
      assert.equal((await send(port, preflight)).headers['access-control-allow-headers'], '*');
      assert.equal((await send(port, get)).headers['access-control-expose-headers'], '*');
    } finally {
      await close(app);
    }
  });
});
