import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  AccessControlConfig,
  AladoServer,
  accessControl,
  allOf,
  defineResponse,
  get,
  initializeApplication,
} from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const ok = { statusCode: 200, headers: json, body: { ok: true } };
const role = (name: string): AccessControlConfig<string> => ({
  inputProperty: 'headers.X-Role',
  expectedValue: name,
  statusCode: 403,
  message: `Needs ${name}`,
});
const owner: AccessControlConfig<string> = {
  inputProperty: 'headers.x-user',
  compareWithProperty: 'query.owner',
  statusCode: 403,
  message: 'Not the owner',
};
const asUser = (user: string, roleName?: string) => ({ 'x-user': user, ...(roleName ? { 'x-role': roleName } : {}) });

describe('@accessControl alternatives', () => {
  const appId = 'access-control-alternatives';
  let app: AladoServer;
  let port: number;
  const calls: string[] = [];

  before(async () => {
    class C {
      @get('/either', { appId })
      @defineResponse(ok)
      @accessControl(role('admin'), role('editor'))
      async either() {
        return ok;
      }

      @get('/group-or-admin', { appId })
      @defineResponse(ok)
      @accessControl(
        [
          role('member'),
          owner,
        ],
        role('admin'),
      )
      async groupOrAdmin() {
        return ok;
      }

      @get('/all-of', { appId })
      @defineResponse(ok)
      @accessControl(allOf(role('member'), owner), role('admin'))
      async allOfGroup() {
        return ok;
      }

      @get('/both', { appId })
      @defineResponse(ok)
      @accessControl([
        role('member'),
        owner,
      ])
      async both() {
        return ok;
      }

      @get('/first-wins', { appId })
      @defineResponse(ok)
      @accessControl(
        {
          inputProperty: 'headers.x-user',
          accessControlHandler: async () => (calls.push('first'), true),
          statusCode: 403,
          message: 'first',
        },
        {
          inputProperty: 'headers.x-user',
          accessControlHandler: async () => (calls.push('second'), true),
          statusCode: 403,
          message: 'second',
        },
      )
      async firstWins() {
        return ok;
      }
    }
    app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [C] });
    port = await listen(app);
  });

  after(() => close(app));

  const call = (path: string, headers: Record<string, string>) => send(port, { path, headers });

  it('allows a request any one alternative accepts, and answers with the first one error otherwise', async () => {
    assert.equal((await call('/either', { 'X-Role': 'admin' })).status, 200);
    assert.equal((await call('/either', { 'x-role': 'editor' })).status, 200);
    const refused = await call('/either', { 'x-role': 'viewer' });
    assert.equal(refused.status, 403);
    assert.deepEqual(refused.json(), { message: 'Needs admin' });
  });

  it('needs every rule of a group, with an array or allOf()', async () => {
    for (const path of [
      '/group-or-admin',
      '/all-of',
    ]) {
      assert.equal((await call(`${path}?owner=u1`, asUser('u1', 'member'))).status, 200);
      assert.equal((await call(`${path}?owner=u2`, asUser('u1', 'admin'))).status, 200);
      const notOwner = await call(`${path}?owner=u2`, asUser('u1', 'member'));
      assert.equal(notOwner.status, 403);
      assert.deepEqual(notOwner.json(), { message: 'Not the owner' });
      assert.deepEqual((await call(`${path}?owner=u1`, asUser('u1'))).json(), { message: 'Needs member' });
    }
  });

  it('keeps a single list of rules meaning all of them, as before', async () => {
    assert.equal((await call('/both?owner=u1', asUser('u1', 'member'))).status, 200);
    assert.equal((await call('/both?owner=u1', asUser('u1', 'admin'))).status, 403);
    assert.equal((await call('/both?owner=u2', asUser('u1', 'member'))).status, 403);
  });

  it('stops at the first alternative that allows the request', async () => {
    calls.length = 0;
    assert.equal((await call('/first-wins', { 'x-user': 'u1' })).status, 200);
    assert.deepEqual(calls, ['first']);
  });

  it('refuses @accessControl() without any alternative', () => {
    assert.throws(() => accessControl(), /@accessControl needs at least one rule/);
  });
});

describe('Context.accessControl { anyOf }', () => {
  let app: AladoServer;
  let port: number;
  const context = (accessControl: unknown, extra: Record<string, unknown> = {}) =>
    ({
      title: 'any-of',
      accessControl,
      request: {},
      options: { allowUnknownFields: true },
      response: { statusCode: 200, body: { ok: true } },
      ...extra,
    }) as any;

  before(async () => {
    app = new AladoServer(baseOptions('access-control-any-of'));
    app.get(
      '/any',
      context({
        anyOf: [
          [
            role('member'),
            owner,
          ],
          role('admin'),
        ],
      }),
      async () => ok,
    );
    app.post(
      '/body',
      context({
        anyOf: [
          role('admin'),
          {
            inputProperty: 'body.ownerId',
            compareWithProperty: 'headers.x-user',
            statusCode: 403,
            message: 'Not the owner',
          },
        ],
      }),
      async () => ok,
    );
    port = await listen(app);
  });

  after(() => close(app));

  it('allows any alternative, a group needing all its rules', async () => {
    assert.equal((await send(port, { path: '/any?owner=u1', headers: asUser('u1', 'member') })).status, 200);
    assert.equal((await send(port, { path: '/any', headers: asUser('u1', 'admin') })).status, 200);
    assert.equal((await send(port, { path: '/any?owner=u2', headers: asUser('u1', 'member') })).status, 403);
  });

  it('reads the body before access control when only one alternative reads it', async () => {
    assert.equal((await sendJson(port, 'POST', '/body', { ownerId: 'u1' }, { 'x-user': 'u1' })).status, 200);
    assert.equal((await sendJson(port, 'POST', '/body', { ownerId: 'u2' }, { 'x-user': 'u1' })).status, 403);
    assert.equal((await sendJson(port, 'POST', '/body', { ownerId: { $ne: null } }, { 'x-user': 'u1' })).status, 403);
    assert.equal((await sendJson(port, 'POST', '/body', {}, { 'x-role': 'admin' })).status, 200);
  });

  it('refuses an anyOf that is empty, holds an empty or nested group, or has other keys', () => {
    const register = (accessControl: unknown) =>
      app.get(`/bad-${Math.random()}`, context(accessControl), async () => ok);
    assert.throws(() => register({ anyOf: [] }), /anyOf should list at least one alternative/);
    assert.throws(() => register({ anyOf: [[]] }), /anyOf\[0\] is an empty group of rules/);
    assert.throws(() => register({ anyOf: [[[role('admin')]]] }), /anyOf\[0\]\[0\] should be an object/);
    assert.throws(() => register({ anyOf: [role('admin')], allOf: [] }), /should be an array of rules .* or \{ anyOf/);
    assert.throws(
      () => register({ anyOf: [{ ...role('admin'), expectedValu: 'x' }] }),
      /anyOf\[0\]\.expectedValu is not a rule property/,
    );
  });
});
