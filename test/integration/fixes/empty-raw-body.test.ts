import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('rawBody of an empty body', () => {
  it("is '' on a route with rawBody: true", async () => {
    const app = new AladoServer(baseOptions('fix-empty-raw-body'));
    const sign = (text: string) => createHmac('sha256', 'secret').update(text).digest('hex');
    app.post('/hook', context({ options: { rawBody: true, isHidden: true } }), (req) => ({
      statusCode: 200,
      body: { ok: sign(req.rawBody) === req.headers['x-signature'], raw: req.rawBody },
    }));
    const port = await listen(app);
    try {
      for (const headers of [
        { 'X-Signature': sign('') },
        { 'X-Signature': sign(''), 'Content-Type': 'application/json' },
      ] as Record<string, string>[]) {
        const r = await send(port, { method: 'POST', path: '/hook', headers });
        assert.equal(r.status, 200);
        assert.deepEqual(r.json(), { ok: true, raw: '' });
      }
    } finally {
      await close(app);
    }
  });
});
