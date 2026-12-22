import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context: any = {
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
};

describe('stream bodies in object mode', () => {
  it('answers 500 and logs a stream that gives objects, instead of ending the process', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-object-streams-1', { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    app.get('/cursor', context, () => ({ statusCode: 200, body: Readable.from([{ id: 1 }]) }));
    app.get('/length', context, () => ({
      statusCode: 200,
      headers: { 'Content-Length': '8' },
      body: Readable.from([{ id: 1 }]),
    }));
    const port = await listen(app);
    try {
      for (const path of [
        '/cursor',
        '/length',
      ]) {
        assert.equal((await send(port, { path })).status, 500, path);
      }
      assert.match(logged[0], /gave a value of type object, not text or bytes/);
      assert.equal(logged.length, 2);
    } finally {
      await close(app);
    }
  });

  it('ends the connection at an object after text, and the server goes on', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-object-streams-2', { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    app.get('/mixed', context, () => ({
      statusCode: 200,
      body: Readable.from([
        'text',
        { id: 1 },
      ]),
    }));
    app.get('/ok', context, () => ({ statusCode: 200, body: 'ok' }));
    const port = await listen(app);
    try {
      await assert.rejects(
        Promise.race([
          send(port, { path: '/mixed' }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('cut')), 300)),
        ]),
      );
      assert.match(logged.join(), /not text or bytes/);
      assert.equal((await send(port, { path: '/ok' })).text, 'ok');
    } finally {
      await close(app);
    }
  });

  it('sends text, bytes, no items and a failing source as before', async () => {
    const app = new AladoServer(baseOptions('fix-object-streams-3'));
    app.get('/text', context, () => ({
      statusCode: 200,
      body: Readable.from([
        'a',
        Buffer.from('b'),
        'c',
      ]),
    }));
    app.get('/length', context, () => ({
      statusCode: 200,
      headers: { 'Content-Length': '2' },
      body: Readable.from([
        'a',
        'b',
      ]),
    }));
    app.get('/empty', context, () => ({ statusCode: 200, body: Readable.from([]) }));
    app.get('/fails', context, () => ({
      statusCode: 200,
      body: Readable.from(
        (async function* () {
          throw new Error('db lost');
        })(),
      ),
    }));
    const port = await listen(app);
    try {
      assert.equal((await send(port, { path: '/text' })).text, 'abc');
      assert.equal((await send(port, { path: '/length' })).text, 'ab');
      assert.equal((await send(port, { path: '/empty' })).status, 200);
      assert.equal((await send(port, { path: '/fails' })).status, 500);
      assert.equal((await send(port, { method: 'HEAD', path: '/text' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
