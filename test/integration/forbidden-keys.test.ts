import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../src';
import { baseOptions, close, listen, send, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const open = {
  title: 'echo',
  options: { allowUnknownFields: true },
  request: {},
  response: { statusCode: 200, body: {} },
} as any;

let app: AladoServer;
let port: number;

before(async () => {
  app = new AladoServer(baseOptions('forbidden-keys'));
  app.post('/b', open, async (req: any) => ({
    statusCode: 200,
    headers: json,
    body: { body: req.body, ownProto: Object.prototype.hasOwnProperty.call(req.body, '__proto__') },
  }));
  app.get('/q', open, async (req: any) => ({ statusCode: 200, headers: json, body: { query: req.query } }));
  port = await listen(app);
});

after(() => close(app));

describe('forbidden body keys', () => {
  it('keeps JSON fields that only contain "prototype" or "constructor"', async () => {
    const res = await sendJson(port, 'POST', '/b', {
      prototypeUrl: 'x',
      constructorId: 1,
      nested: { myConstructor: 2, constructor: 3 },
      constructor: 4,
      keep: 5,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json().body, { prototypeUrl: 'x', constructorId: 1, nested: { myConstructor: 2 }, keep: 5 });
  });

  it('still drops __proto__ from JSON', async () => {
    const res = await send(port, {
      method: 'POST',
      path: '/b',
      headers: json,
      body: '{"__proto__":{"isAdmin":true},"keep":1}',
    });
    assert.deepEqual(res.json(), { body: { keep: 1 }, ownProto: false });
  });

  it('drops __proto__ and constructor written with \\u escapes', async () => {
    const res = await send(port, {
      method: 'POST',
      path: '/b',
      headers: json,
      body: '{"\\u005f_proto__":{"isAdmin":true},"\\u0063onstructor":{"x":1},"caf\\u00e9":1}',
    });
    assert.deepEqual(res.json(), { body: { 'caf\u00e9': 1 }, ownProto: false });
  });

  it('keeps urlencoded fields that only contain "prototype" or "constructor"', async () => {
    const res = await send(port, {
      method: 'POST',
      path: '/b',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'prototypeUrl=x&constructorId=1&constructor=2&__proto__=3&keep=4',
    });
    assert.deepEqual(res.json().body, { prototypeUrl: 'x', constructorId: '1', keep: '4' });
  });

  it('drops every forbidden key from query strings, also with a [] suffix', async () => {
    const res = await send(port, {
      path: '/q?__defineGetter__=1&__defineSetter__[]=2&constructor[]=3&prototype=4&__proto__[]=5&keep=6',
    });
    assert.deepEqual(res.json().query, { keep: '6' });
  });

  it('drops every forbidden key from urlencoded and multipart forms, also with a [] suffix', async () => {
    const form = await send(port, {
      method: 'POST',
      path: '/b',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: '__defineGetter__[]=1&__defineSetter__=2&prototype[]=3&keep=4',
    });
    assert.deepEqual(form.json().body, { keep: '4' });
    const part = (name: string, value: string) =>
      `--b\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const multipart = await send(port, {
      method: 'POST',
      path: '/b',
      headers: { 'Content-Type': 'multipart/form-data; boundary=b' },
      body: `${part('__defineGetter__[]', '1')}${part('constructor[]', '2')}${part('keep', '3')}--b--\r\n`,
    });
    assert.deepEqual(multipart.json().body, { keep: '3' });
  });

  it('drops every forbidden key from XML elements and attributes', async () => {
    const res = await send(port, {
      method: 'POST',
      path: '/b',
      headers: { 'Content-Type': 'application/xml' },
      body: '<r><a __defineGetter__="1" id="2"/><__defineSetter__>3</__defineSetter__><keep>4</keep></r>',
    });
    assert.deepEqual(res.json().body, { r: { a: { '@ns': null, '@attrs': { id: '2' } }, keep: '4', '@ns': null } });
  });
});
