import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const error = { statusCode: 400, message: 'invalid email' };
const json = { 'Content-Type': 'application/json' };

describe('a validator built with .required() makes its field required', () => {
  const app = new AladoServer(baseOptions('required-validator'));
  // one definition shared by two routes, as a DTO is
  const email = { validation: { handler: validate.string().email().required().build(), error } };
  let port: number;

  before(async () => {
    const echo = async (req: any) => ({ statusCode: 200, headers: json, body: { body: req.body, query: req.query } });
    const route = (request: any) => ({
      title: 't',
      request,
      options: { allowUnknownFields: false },
      response: { statusCode: 200, body: {} },
    });
    app.post('/build', route({ body: { email } }) as any, echo);
    app.post('/shared', route({ body: { email } }) as any, echo);
    app.post(
      '/build-sync',
      route({
        body: { email: { validation: { handler: validate.string().email().required().buildSync(), error } } },
      }) as any,
      echo,
    );
    app.get(
      '/query',
      route({
        query: { page: { validation: { handler: validate.number().integer().required().build(), error } } },
      }) as any,
      echo,
    );
    app.post(
      '/optional',
      route({ body: { email: { validation: { handler: validate.string().email().build(), error } } } }) as any,
      echo,
    );
    port = await listen(app);
  });

  after(() => close(app));

  it('refuses a body without the field (build and buildSync)', async () => {
    for (const path of [
      '/build',
      '/shared',
      '/build-sync',
    ]) {
      const res = await sendJson(port, 'POST', path, {});
      assert.equal(res.status, 400, path);
      assert.equal(res.json().message, 'invalid email', path);
    }
  });

  it('still accepts a valid value and refuses an invalid one', async () => {
    assert.equal((await sendJson(port, 'POST', '/build', { email: 'a@b.co' })).status, 200);
    assert.equal((await sendJson(port, 'POST', '/build', { email: 'nope' })).status, 400);
  });

  it('refuses a query without the parameter', async () => {
    assert.equal((await send(port, { path: '/query' })).status, 400);
    assert.deepEqual((await send(port, { path: '/query?page=2' })).json().query, { page: 2 });
  });

  it('leaves a field optional when neither the validator nor the definition requires it', async () => {
    assert.equal((await sendJson(port, 'POST', '/optional', {})).status, 200);
  });

  it('does not change the definition object the routes share', () => {
    assert.equal((email.validation as any).required, undefined);
  });
});

describe('OpenAPI lists a field required by its validator as required', () => {
  it('in the body and the query', () => {
    const app = new AladoServer(
      baseOptions('required-validator-doc', {
        openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
      }),
    );
    const field = (handler: any) => ({ validation: { handler, error }, openApiDoc: { schema: { type: 'string' } } });
    app.post(
      '/users',
      {
        title: 't',
        request: {
          body: { email: field(validate.string().email().required().build()), nick: field(validate.string().build()) },
          query: { invite: field(validate.string().required().buildSync()) },
        },
        options: { allowUnknownFields: false },
        response: { statusCode: 200, headers: json, body: {} },
      } as any,
      async () => ({ statusCode: 200 }),
    );
    const operation = (app as any).router.openApiDocObject.paths['/users'].post;
    assert.equal(operation.requestBody.required, true);
    assert.deepEqual(operation.requestBody.content['application/json'].schema.required, ['email']);
    assert.equal(operation.parameters.find((p: any) => p.name === 'invite').required, true);
  });
});
