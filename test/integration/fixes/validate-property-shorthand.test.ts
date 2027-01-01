import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineRequest, get, initializeApplication, post, validate, validateProperty } from '../../../src';
import { baseOptions, close, listen, send, sendJson } from '../../helpers/http';

class UserDto {
  @validateProperty(validate.string().email().required().build())
  email: string;

  @validateProperty(validate.number().min(18).buildSync())
  age: number;

  @validateProperty({ required: true, handler: (value: unknown) => value === 'yes' })
  consent: string;

  @validateProperty({ handler: validate.string().build(), error: { statusCode: 422, message: 'own message' } })
  nick: string;
}

class PageDto {
  @validateProperty(validate.number().integer().build())
  page: number;
}

describe('@validateProperty with a validator alone', () => {
  it('checks the field and answers 400 with a message that names it', async () => {
    const appId = 'fix-validate-shorthand';
    class C {
      @post('/users', { appId })
      @defineRequest({ body: UserDto })
      create(req: any) {
        return { statusCode: 200, body: req.body };
      }

      @get('/users', { appId })
      @defineRequest({ query: PageDto })
      list(req: any) {
        return { statusCode: 200, body: req.query };
      }
    }
    const docs = { openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } } };
    const app = initializeApplication({ serverOptions: baseOptions(appId, docs), controllers: [C] });
    const port = await listen(app);
    const answer = async (body: object) => {
      const res = await sendJson(port, 'POST', '/users', body);
      return [
        res.status,
        res.json(),
      ];
    };
    try {
      const valid = { email: 'a@b.co', age: 20, consent: 'yes' };
      assert.deepEqual(await answer(valid), [
        200,
        valid,
      ]);
      assert.deepEqual(await answer({ ...valid, email: 'x' }), [
        400,
        { message: 'Invalid email' },
      ]);
      assert.deepEqual(
        await answer({ consent: 'yes' }),
        [
          400,
          { message: 'Invalid email' },
        ],
        'required() is read',
      );
      assert.deepEqual(await answer({ ...valid, age: 3 }), [
        400,
        { message: 'Invalid age' },
      ]);
      assert.deepEqual(await answer({ email: 'a@b.co' }), [
        400,
        { message: 'Invalid consent' },
      ]);
      assert.deepEqual(await answer({ ...valid, nick: 1 }), [
        422,
        { message: 'own message' },
      ]);
      // the conversion of text values still works
      assert.deepEqual((await send(port, { path: '/users?page=2' })).json(), { page: 2 });
      const { paths } = (await send(port, { path: '/docs/swagger.json' })).json();
      const { schema } = paths['/users'].post.requestBody.content['application/json'];
      assert.deepEqual(schema.required, [
        'email',
        'consent',
      ]);
      assert.equal(schema.properties.email.format, 'email');
      assert.match(paths['/users'].post.responses['400'].description, /Invalid email; Invalid age; Invalid consent/);
    } finally {
      await close(app);
    }
  });

  it('refuses a validator without build()', () => {
    for (const given of [
      validate.string(),
      { handler: validate.string() },
    ]) {
      assert.throws(() => {
        class Dto {
          @validateProperty(given as any)
          name: string;
        }
        return Dto;
      }, /Dto\.name got a validator that is not built: end it with \.build\(\)/);
    }
  });
});
