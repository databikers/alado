import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { AladoServer } from '../../../src';
import { mergeHeaders } from '../../../src/request-processor/request-processor';
import { baseOptions, close, listen } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('one response header in two spellings', () => {
  it('goes out once, the later one winning', async () => {
    const app = new AladoServer(baseOptions('fix-header-spellings'));
    app.get('/x', context(), () => ({
      statusCode: 200,
      headers: { 'Content-Type': 'text/plain', 'content-type': 'text/csv' },
      body: 'a,b',
    }));
    const port = await listen(app);
    try {
      const raw: string[] = await new Promise((resolve, reject) => {
        request({ port, path: '/x', agent: false }, (res) => {
          res.resume();
          resolve(res.rawHeaders);
        })
          .on('error', reject)
          .end();
      });
      const types = raw.filter((_, i) => i % 2 === 1 && raw[i - 1].toLowerCase() === 'content-type');
      assert.deepEqual(types, ['text/csv']);
    } finally {
      await close(app);
    }
  });

  it('names that only have the same length are left as they are', () => {
    const many = { 'X-A': '1', 'X-B': '2', Allow: '3', 'Set-Cookie': ['a=1'] };
    assert.deepEqual(mergeHeaders(undefined, undefined, many), many);
  });
});
