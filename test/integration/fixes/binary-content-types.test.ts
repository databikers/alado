import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('bodies of binary types such as xlsx, docx, wasm and tar', () => {
  it('reach the handler as their exact bytes', async () => {
    const app = new AladoServer(baseOptions('fix-binary-types'));
    app.post('/x', context({ options: { rawBody: true, isHidden: true } }), (req) => ({
      statusCode: 200,
      body: { bytes: req.rawBodyBytes?.toString('hex') ?? null, text: req.rawBody ?? null },
    }));
    const port = await listen(app);
    const body = gzipSync('content');
    const post = async (type: string) =>
      (await send(port, { method: 'POST', path: '/x', headers: { 'Content-Type': type }, body })).json();
    try {
      for (const type of [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.oasis.opendocument.text',
        'application/msword',
        'application/wasm',
        'application/x-tar',
        'application/x-7z-compressed',
        'application/vnd.apache.parquet',
        'application/java-archive',
        'application/x-gzip',
      ]) {
        assert.deepEqual(await post(type), { bytes: body.toString('hex'), text: null }, type);
      }
      assert.equal((await post('application/x-yaml')).bytes, null, 'other types stay text');
    } finally {
      await close(app);
    }
  });
});
