import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoServer,
  TypedRequest,
  defineRequest,
  defineResponse,
  fileUploadProperty,
  initializeApplication,
  post,
  query,
  validate,
  validateProperty,
  withAuth,
} from '../../src';
import { baseOptions, close, listen, multipart, send } from '../helpers/http';

const error = { statusCode: 400, message: 'invalid' };
const ok = { statusCode: 200, body: {} };
const docs = { openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } } };
const typed = (type: string) => ({ 'Content-Type': type });

class IdDto {
  @validateProperty({ handler: validate.number().integer().required().build(), error })
  id: number;
}

class FileDto {
  @fileUploadProperty({
    mimetypes: ['text/plain'],
    maxSize: 10,
    required: true,
    mimetypeError: error,
    maxSizeError: error,
    requiredError: error,
  })
  file: string;
}

describe('@defineRequest({ body: String }) and ({ body: Buffer })', () => {
  it('give the body as text, of any text type and not parsed', async () => {
    const appId = 'whole-body-1';
    class C {
      @post('/text/:id', { appId })
      @defineResponse(ok)
      @defineRequest({ path: IdDto, body: String })
      async text(req: TypedRequest<{ path: IdDto; body: string }>) {
        return { statusCode: 200, body: { body: req.body, rawBody: req.rawBody ?? null, id: req.path.id + 1 } };
      }

      @query('/search', { appId })
      @defineResponse(ok)
      @defineRequest({ body: String })
      search(req: TypedRequest<{ body: string }>) {
        return { statusCode: 200, body: { length: req.body.length } };
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId, docs), controllers: [C] });
    const port = await listen(app);
    const text = async (headers: Record<string, string>, body?: string | Buffer) => {
      const res = await send(port, { method: 'POST', path: '/text/1', headers, body });
      return res.status === 200 ? res.json().body : res.status;
    };
    try {
      assert.deepEqual((await send(port, { method: 'POST', path: '/text/1', body: 'привіт' })).json(), {
        body: 'привіт',
        rawBody: 'привіт',
        id: 2,
      });
      for (const [
        type,
        body,
      ] of [
        [
          'text/plain',
          'plain',
        ],
        [
          'text/csv; charset=utf-8',
          'a;b\n1;2',
        ],
        [
          'application/json',
          '{"a": 1, }',
        ],
        [
          'application/xml',
          '<a>1</a>',
        ],
        [
          'application/x-www-form-urlencoded',
          'a=1&b=%20',
        ],
        [
          'application/graphql',
          '{ users { id } }',
        ],
      ]) {
        assert.equal(await text(typed(type), body), body);
      }
      assert.equal(await text({}), '', 'no body is an empty text');
      assert.equal(await text(typed('text/plain'), '\ufeffbom'), 'bom');
      assert.equal(await text(typed('image/png'), 'x'), 415);
      assert.equal(await text(typed('application/octet-stream'), 'x'), 415);
      assert.equal(await text(typed('multipart/form-data; boundary=x'), '--x--'), 415);
      assert.equal(await text(typed('text/plain; charset=windows-1251'), 'x'), 415);
      const latin = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>\u00e9</a>', 'latin1');
      assert.equal(await text(typed('text/xml'), latin), 415);
      assert.equal((await send(port, { method: 'POST', path: '/text/x', body: 'a' })).status, 400, 'path is checked');
      assert.deepEqual((await send(port, { method: 'QUERY', path: '/search', body: 'abc' })).json(), { length: 3 });
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(paths['/text/{id}'].post.requestBody, {
        content: { 'text/plain': { schema: { type: 'string' } } },
      });
    } finally {
      await close(app);
    }
  });

  it('give the exact bytes, whatever the type', async () => {
    const appId = 'whole-body-2';
    class C {
      @post('/bytes', { appId, maxBodySizeBytes: 5000 })
      @defineResponse(ok)
      @defineRequest({ body: Buffer })
      async bytes(req: TypedRequest<{ body: Buffer }>) {
        assert.ok(Buffer.isBuffer(req.body));
        assert.equal(req.rawBodyBytes, req.body);
        assert.equal(req.rawBody, undefined);
        return { statusCode: 200, body: req.body };
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId, docs), controllers: [C] });
    const port = await listen(app);
    const bytes = Buffer.from([
      0,
      255,
      254,
      128,
      10,
    ]);
    const post_ = (headers: Record<string, string>, body?: Buffer) =>
      send(port, { method: 'POST', path: '/bytes', headers, body });
    try {
      for (const type of [
        'application/octet-stream',
        'application/json',
        'text/plain; charset=koi8-r',
        'x/y',
      ]) {
        const res = await post_(typed(type), bytes);
        assert.equal(res.status, 200, type);
        assert.equal(Number(res.headers['content-length']), bytes.length, type);
      }
      const form = multipart([{ name: 'a', value: '1' }]);
      assert.equal((await post_(typed(form.contentType), form.body)).text, form.body.toString());
      assert.equal((await post_({})).text, '');
      assert.equal((await post_({}, Buffer.alloc(5001))).status, 413);
      assert.equal((await post_({ 'Content-Encoding': 'gzip' }, bytes)).status, 415);
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.deepEqual(paths['/bytes'].post.requestBody, {
        content: {
          'application/octet-stream': {
            schema: { type: 'string', format: 'binary', contentMediaType: 'application/octet-stream' },
          },
        },
      });
    } finally {
      await close(app);
    }
  });

  it('can be used for a signature, in a context, and for two routes', async () => {
    const signed = {
      inputProperty: 'rawBody',
      accessControlHandler: (v: unknown) => v === 'signed',
      statusCode: 403,
      message: 'x',
    };
    const context: any = { title: 'x', response: ok, accessControl: [signed], request: { body: String } };
    const app = new AladoServer(baseOptions('whole-body-3'));
    app.post('/a', context, (req) => ({ statusCode: 200, body: { body: req.body } }));
    app.post('/b', context, (req) => ({ statusCode: 200, body: { body: req.body } }));
    const port = await listen(app);
    try {
      for (const path of [
        '/a',
        '/b',
      ]) {
        assert.deepEqual((await send(port, { method: 'POST', path, body: 'signed' })).json(), { body: 'signed' });
        assert.equal((await send(port, { method: 'POST', path, body: 'other' })).status, 403);
      }
    } finally {
      await close(app);
    }
  });

  it('are refused at startup where they cannot work', () => {
    const app = new AladoServer(baseOptions('whole-body-4'));
    const auth = (inputProperty: string) => ({ inputProperty, outputProperty: 'auth.x', handler: () => 1, error });
    const rule = { inputProperty: 'rawBody', expectedValue: 'x', statusCode: 403, message: 'x' };
    const route = (method: 'get' | 'post', path: string, extra: object) => () =>
      app[method](path, { title: 'x', response: ok, ...extra } as any, () => ok);
    assert.throws(route('get', '/a', { request: { body: String } }), { code: 'BODY_NOT_ALLOWED' });
    assert.throws(route('post', '/b', { request: { body: String }, auth: auth('body.token') }), { code: 'WHOLE_BODY' });
    assert.throws(route('post', '/c', { request: { body: Buffer }, accessControl: [rule] }), { code: 'WHOLE_BODY' });
    assert.throws(route('post', '/d', { request: { body: Buffer, files: { a: {} } } }), { code: 'WHOLE_BODY' });
    assert.throws(() => defineRequest({ query: String }), /should be a DTO class|has no field/);
    assert.doesNotThrow(() => defineRequest({ files: FileDto }));
    assert.doesNotThrow(() => withAuth(auth('headers.x') as any));
  });
});
