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
const docs = { enable: true, route: '/docs', info: { title: 'T', version: '1', description: 'd' } };
const documented = async (app: AladoServer) => {
  const port = await listen(app);
  try {
    const r = await send(port, { path: '/docs/swagger.json' });
    assert.equal(r.status, 200, r.text);
    return r.json();
  } finally {
    await close(app);
  }
};

describe('a file field that may hold several files', () => {
  const error = { statusCode: 400, message: 'bad' };
  const file = {
    mimetypes: ['image/png'],
    maxSize: 10,
    requiredError: error,
    maxSizeError: error,
    mimetypeError: error,
  };
  const schemaWith = async (appId: string, parsing: any) => {
    const app = new AladoServer(baseOptions(appId, { openApiDoc: docs, parsing }));
    app.post('/x', context({ options: {}, request: { files: { docs: file } } }), () => ({ statusCode: 200 }));
    const { paths } = await documented(app);
    return paths['/x'].post.requestBody.content['multipart/form-data'].schema.properties.docs;
  };

  it('is documented as a list', async () => {
    const one = { type: 'string', format: 'binary', contentMediaType: 'application/octet-stream' };
    assert.deepEqual(await schemaWith('fix-doc-files-1', { repeatedFiles: 'array', maxFilesPerField: 5 }), {
      type: 'array',
      items: one,
      maxItems: 5,
    });
    assert.deepEqual(await schemaWith('fix-doc-files-2', { repeatedFiles: 'array', maxFilesPerField: 0 }), {
      type: 'array',
      items: one,
    });
    assert.deepEqual(await schemaWith('fix-doc-files-3', undefined), one);
    assert.deepEqual(await schemaWith('fix-doc-files-4', { repeatedFiles: 'last', maxFilesPerField: 5 }), one);
  });
});
