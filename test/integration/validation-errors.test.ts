import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoServer,
  defineRequest,
  defineResponse,
  fileUploadProperty,
  initializeApplication,
  post,
  transformProperty,
  validate,
  validateProperty,
} from '../../src';
import { baseOptions, close, listen, multipart, send, sendJson } from '../helpers/http';

const bad = (message: string, statusCode: number = 400) => ({ statusCode, message });
const later = (ok: boolean) => () => new Promise<boolean>((resolve) => setTimeout(() => resolve(ok), 5));

class IdDto {
  @validateProperty({ handler: validate.number().integer().required().build(), error: bad('bad id', 422) })
  id: number;
}
class UserDto {
  @validateProperty({ handler: validate.string().email().required().buildSync(), error: bad('bad email') })
  email: string;

  @validateProperty({ handler: later(false), error: bad('bad nick') })
  nick: string;

  @validateProperty({ handler: validate.number().required().buildSync(), error: bad('bad age') })
  age: number;

  @validateProperty({ handler: () => true, error: bad('unknown city') })
  @transformProperty((city: string) => {
    if (city !== 'Bangkok') {
      throw new Error('no such city');
    }
    return city;
  })
  city: string;
}
class FormDto {
  @validateProperty({ handler: validate.number().required().buildSync(), error: bad('bad total') })
  total: number;
}
const file = {
  mimetypes: ['text/plain'],
  maxSize: 3,
  required: true,
  mimetypeError: bad('bad type', 415),
  maxSizeError: bad('too large', 413),
  requiredError: bad('file needed'),
};
class FilesDto {
  @fileUploadProperty(file)
  cv: string;

  @fileUploadProperty(file)
  letter: string;

  @fileUploadProperty({ ...file, required: false })
  photo: string;
}

async function start(appId: string, extra: Record<string, unknown>) {
  let calls = 0;
  class C {
    @post('/users/:id', { appId })
    @defineResponse({ statusCode: 200, body: {} })
    @defineRequest({ path: IdDto, body: UserDto })
    async user(req: any) {
      calls++;
      return { statusCode: 200, body: { path: req.path, body: req.body } };
    }

    @post('/form', { appId })
    @defineResponse({ statusCode: 200, body: {} })
    @defineRequest({ body: FormDto, files: FilesDto })
    async form() {
      calls++;
      return { statusCode: 200, body: {} };
    }
  }
  const app = initializeApplication({ serverOptions: baseOptions(appId, extra), controllers: [C] });
  return { app, port: await listen(app), calls: () => calls };
}

describe('validationErrors', () => {
  const invalid = { email: 'x', nick: 'n', age: 'y', city: 'Paris' };

  it("'all' lists every refused field of every part, with the status and message of the first", async () => {
    const seen: any[] = [];
    const logged: unknown[] = [];
    const { app, port, calls } = await start('validation-errors-1', {
      validationErrors: 'all',
      hooks: { beforeSend: (_req: any, res: any) => void seen.push(res.body) },
      logger: { log: () => undefined, error: (e: unknown) => logged.push(e) },
      openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
    });
    try {
      const res = await sendJson(port, 'POST', '/users/abc', invalid);
      assert.equal(res.status, 422);
      assert.deepEqual(res.json(), {
        message: 'bad id',
        errors: [
          { field: 'path.id', message: 'bad id' },
          { field: 'body.email', message: 'bad email' },
          { field: 'body.nick', message: 'bad nick' },
          { field: 'body.age', message: 'bad age' },
          { field: 'body.city', message: 'unknown city' },
        ],
      });
      assert.deepEqual(seen[0], res.json(), 'a beforeSend hook can change the shape');
      assert.match(String(logged[0]), /transform of body\.city threw/, 'a failing transform is still logged');

      assert.deepEqual((await sendJson(port, 'POST', '/users/1', {})).json().errors, [
        { field: 'body.email', message: 'bad email' },
        { field: 'body.age', message: 'bad age' },
      ]);
      assert.deepEqual((await sendJson(port, 'POST', '/users/x', [1])).json().errors, [
        { field: 'path.id', message: 'bad id' },
        { field: 'body', message: 'Invalid request body: an object is expected' },
      ]);

      const { body, contentType } = multipart([
        { name: 'total', value: 'x' },
        { name: 'cv', value: 'long text', filename: 'a.txt', contentType: 'text/plain' },
        { name: 'photo', value: 'x', filename: 'a.png', contentType: 'image/png' },
      ]);
      const form = await send(port, { method: 'POST', path: '/form', headers: { 'Content-Type': contentType }, body });
      assert.equal(form.status, 400);
      assert.deepEqual(form.json().errors, [
        { field: 'body.total', message: 'bad total' },
        { field: 'files.cv', message: 'too large' },
        { field: 'files.letter', message: 'file needed' },
        { field: 'files.photo', message: 'bad type' },
      ]);
      assert.equal(calls(), 0, 'the handler is never called');

      const valid = await sendJson(port, 'POST', '/users/7', { email: 'a@b.co', age: 3, city: 'Bangkok', extra: 1 });
      assert.deepEqual(valid.json(), { path: { id: 7 }, body: { email: 'a@b.co', age: 3, city: 'Bangkok' } });

      // errors that are not about fields have no list
      const broken = await send(port, {
        method: 'POST',
        path: '/users/7',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assert.deepEqual(broken.json(), { message: 'Invalid JSON body' });
      assert.deepEqual((await send(port, { path: '/none' })).json(), { message: 'Not Found' });
      const doc = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.equal(doc.components.schemas.Error.properties.errors.type, 'array');
    } finally {
      await close(app);
    }
  });

  for (const validationErrors of [
    undefined,
    'first',
  ]) {
    it(`${validationErrors ?? 'left out'}: the first refused field only, and the rest is not checked`, async () => {
      const { app, port } = await start(`validation-errors-2-${validationErrors}`, {
        validationErrors,
        openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
      });
      try {
        const res = await sendJson(port, 'POST', '/users/1', invalid);
        assert.equal(res.status, 400);
        assert.deepEqual(res.json(), { message: 'bad email' });
        const doc = (await send(port, { path: '/docs/swagger.json' })).json();
        assert.equal(doc.components.schemas.Error.properties.errors, undefined);
      } finally {
        await close(app);
      }
    });
  }

  it('takes no other value', () => {
    assert.throws(
      () => new AladoServer(baseOptions('validation-errors-3', { validationErrors: 'every' })),
      /validationErrors should be 'first' or 'all'/,
    );
  });
});
