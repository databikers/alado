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

describe('a malformed path parameter', () => {
  const headers = { Origin: 'https://app.example.com' };

  it('is answered with 400 and the CORS headers', async () => {
    const app = new AladoServer(baseOptions('fix-malformed-1', { cors: { enable: true } }));
    app.get('/u/:id', context(), () => ({ statusCode: 200, body: 'x' }));
    const port = await listen(app);
    try {
      const r = await send(port, { path: '/u/%zz', headers });
      assert.equal(r.status, 400);
      assert.deepEqual(r.json(), { message: 'Malformed path parameter' });
      assert.equal(r.headers['access-control-allow-origin'], '*');
      const preflight = await send(port, { method: 'OPTIONS', path: '/u/%zz', headers });
      assert.equal(preflight.status, 204);
    } finally {
      await close(app);
    }
  });

  it('counts for the rate limit', async () => {
    const app = new AladoServer(baseOptions('fix-malformed-2', { rateLimit: { requests: 2, windowMs: 60000 } }));
    app.get('/u/:id', context(), () => ({ statusCode: 200, body: 'x' }));
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/u/%zz' })).status, 400);
      assert.equal((await send(port, { path: '/u/%zz' })).status, 400);
      assert.equal((await send(port, { path: '/u/%zz' })).status, 429);
    } finally {
      await close(app);
    }
  });
});
