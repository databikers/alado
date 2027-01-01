import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  AladoServer,
  HttpError,
  defineRequest,
  defineResponse,
  documentProperty,
  get,
  initializeApplication,
  post,
  validate,
  validateProperty,
} from '../../../src';
import { baseOptions, close, listen, send, sendJson } from '../../helpers/http';

const error = { statusCode: 400, message: 'invalid' };
const docs = { openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } } };

class CreateUserDto {
  @validateProperty({ handler: validate.string().email().required().build(), error })
  email: string;

  @validateProperty({ handler: validate.string().min(8).required().build(), error })
  @documentProperty({ schema: { writeOnly: true } })
  password: string;
}

class UserDto extends CreateUserDto {
  @documentProperty({ schema: { type: 'string' } })
  id: string;

  @documentProperty({
    schema: { type: 'object', properties: { total: { type: 'number' }, any: { type: 'object' } } },
  })
  stats: object;

  @validateProperty({
    handler: validate.object().shape({ city: validate.string().build() }).build(),
    error,
  })
  address: object;

  @validateProperty({
    handler: validate
      .array()
      .items(validate.object().shape({ name: validate.string().build() }).build())
      .build(),
    error,
  })
  roles: object[];

  @validateProperty({
    handler: validate.object().shape({ theme: validate.string().build() }, { allowUnknownKeys: true }).build(),
    error,
  })
  settings: object;
}

const stored = {
  id: '1',
  email: 'a@b.co',
  password: 'hash',
  passwordHash: 'SECRET',
  address: { city: 'Bangkok', geo: 'SECRET' },
  roles: [
    { name: 'admin', grantedBy: 'SECRET' },
  ],
  settings: { theme: 'dark', beta: true },
  stats: { total: 1, any: { kept: true }, internal: 'SECRET' },
};
const sent = {
  id: '1',
  email: 'a@b.co',
  address: { city: 'Bangkok' },
  roles: [{ name: 'admin' }],
  settings: { theme: 'dark', beta: true },
  stats: { total: 1, any: { kept: true } },
};

describe('a response declared with a DTO class', () => {
  it('is sent with its declared fields only, on any success status', async () => {
    const appId = 'fix-response-dto-1';
    class Document {
      private readonly data = stored;
      toJSON() {
        return this.data;
      }
    }
    class C {
      @get('/one', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async one() {
        return { statusCode: 200, body: stored };
      }

      @get('/sync', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      sync() {
        return { statusCode: 200, body: stored };
      }

      @get('/list', { appId })
      @defineResponse({ statusCode: 200, body: [UserDto] })
      async list() {
        return {
          statusCode: 200,
          body: [
            stored,
            new Document(),
          ],
        };
      }

      @get('/document', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async document() {
        return { statusCode: 200, body: new Document() };
      }

      @post('/users', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      @defineRequest({ body: CreateUserDto })
      async create(req: any) {
        return { statusCode: 201, body: { ...req.body, id: '2', hash: 'SECRET' } };
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId, docs), controllers: [C] });
    const port = await listen(app);
    try {
      assert.deepEqual((await send(port, { path: '/one' })).json(), sent);
      assert.deepEqual((await send(port, { path: '/sync' })).json(), sent);
      assert.deepEqual((await send(port, { path: '/list' })).json(), [
        sent,
        sent,
      ]);
      assert.deepEqual((await send(port, { path: '/document' })).json(), sent);
      const created = await sendJson(port, 'POST', '/users', { email: 'a@b.co', password: 'long enough' });
      assert.equal(created.status, 201);
      assert.deepEqual(created.json(), { id: '2', email: 'a@b.co' });
      const head = await send(port, { method: 'HEAD', path: '/one' });
      assert.equal(Number(head.headers['content-length']), Buffer.byteLength(JSON.stringify(sent)));

      const doc = (await send(port, { path: '/docs/swagger.json' })).json();
      const schema = doc.components.schemas.GetOne200;
      assert.deepEqual(Object.keys(schema.properties), [
        'email',
        'password',
        'id',
        'stats',
        'address',
        'roles',
        'settings',
      ]);
      assert.deepEqual(schema.required, [
        'email',
        'password',
      ]);
      assert.equal(schema.properties.password.writeOnly, true);
      assert.equal(doc.paths['/list'].get.responses['200'].content['application/json'].schema.type, 'array');
    } finally {
      await close(app);
    }
  });

  it('leaves errors, text, bytes and streams alone, and a hook may still add to the body', async () => {
    const appId = 'fix-response-dto-2';
    const bodies: Record<string, unknown> = {
      text: '{"raw":true}',
      bytes: Buffer.from('bytes'),
      stream: () =>
        Readable.from([
          'str',
          'eam',
        ]),
      null: null,
    };
    class C {
      @get('/kind/:kind', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async kind(req: any) {
        const body = bodies[req.url.split('/').pop()];
        return { statusCode: 200, body: typeof body === 'function' ? body() : body };
      }

      @get('/not-found', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async notFound() {
        return { statusCode: 404, body: { message: 'No such user', hint: 'x' } };
      }

      @get('/thrown', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async thrown() {
        throw new HttpError(409, 'Taken');
      }

      @get('/example', { appId })
      @defineResponse({ statusCode: 200, body: { id: '1' } })
      async example() {
        return { statusCode: 200, body: { id: '1', extra: 'kept as before' } };
      }

      @get('/hooked', { appId })
      @defineResponse({ statusCode: 200, body: UserDto })
      async hooked() {
        return { statusCode: 200, body: { id: '1', secret: 'SECRET' } };
      }
    }
    const beforeSend = (req: any, res: any) => {
      if (req.url === '/hooked') {
        assert.deepEqual(res.body, { id: '1' });
        res.body = { ...res.body, requestId: 'r1' };
      }
    };
    const app = initializeApplication({
      serverOptions: baseOptions(appId, { hooks: { beforeSend } }),
      controllers: [C],
    });
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/kind/text' })).text, '{"raw":true}');
      assert.equal((await send(port, { path: '/kind/bytes' })).text, 'bytes');
      assert.equal((await send(port, { path: '/kind/stream' })).text, 'stream');
      assert.equal((await send(port, { path: '/kind/null' })).text, '');
      assert.deepEqual((await send(port, { path: '/not-found' })).json(), { message: 'No such user', hint: 'x' });
      assert.deepEqual((await send(port, { path: '/thrown' })).json(), { message: 'Taken' });
      assert.deepEqual((await send(port, { path: '/example' })).json(), { id: '1', extra: 'kept as before' });
      assert.deepEqual((await send(port, { path: '/hooked' })).json(), { id: '1', requestId: 'r1' });
    } finally {
      await close(app);
    }
  });

  it('works in a route context, also one used for two routes, and refuses a class that names no fields', async () => {
    const app = new AladoServer(baseOptions('fix-response-dto-3'));
    const context: any = { title: 'x', response: { statusCode: 200, body: UserDto } };
    app.get('/a', context, () => ({ statusCode: 200, body: stored }));
    app.get('/b', context, () => ({ statusCode: 200, body: stored }));
    class Plain {
      id: string;
    }
    const register = (path: string, response: any) => () => app.get(path, { title: 'x', response }, () => response);
    assert.throws(register('/c', { statusCode: 200, body: Plain }), /GET \/c: Plain has no field/);
    assert.throws(register('/d', { statusCode: 200, body: [undefined] }), /import cycle/);
    assert.throws(
      register('/e', {
        statusCode: 200,
        body: [
          UserDto,
          UserDto,
        ],
      }),
      /one class/,
    );
    assert.doesNotThrow(register('/f', { statusCode: 200, headers: { 'content-type': 'image/png' }, body: Buffer }));
    const port = await listen(app);
    try {
      assert.deepEqual((await send(port, { path: '/a' })).json(), sent);
      assert.deepEqual((await send(port, { path: '/b' })).json(), sent);
    } finally {
      await close(app);
    }
  });
});
