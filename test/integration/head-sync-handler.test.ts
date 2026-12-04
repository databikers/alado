import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, Context, Response } from '../../src';
import { baseOptions, close, listen, send } from '../helpers/http';

const context = (title: string): Context<any> => ({
  title,
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
});

describe('AladoServer.head()', () => {
  it('takes a handler that answers synchronously, as every other method does', async () => {
    const app = new AladoServer(baseOptions('head-sync-handler'));
    // no `as any` and no async: these must type-check as they are
    const sync = (): Response<any> => ({ statusCode: 200, headers: { 'X-Exists': 'yes' } });
    const later = async (): Promise<Response<any>> => ({ statusCode: 200, headers: { 'X-Exists': 'later' } });
    app.head('/sync', context('sync'), sync);
    app.head('/async', context('async'), later);
    const port = await listen(app);
    try {
      const first = await send(port, { method: 'HEAD', path: '/sync' });
      assert.equal(first.status, 200);
      assert.equal(first.headers['x-exists'], 'yes');
      assert.equal(first.text, '');
      const second = await send(port, { method: 'HEAD', path: '/async' });
      assert.equal(second.status, 200);
      assert.equal(second.headers['x-exists'], 'later');
    } finally {
      await close(app);
    }
  });
});
