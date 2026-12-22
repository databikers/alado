import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { AladoServer } from '../../../src';
import { baseOptions, listen, send } from '../../helpers/http';

const context: any = {
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function connect(port: number, text: string = ''): Promise<net.Socket> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1', () => {
      if (text) {
        socket.write(text);
      }
      resolve(socket);
    });
    socket.on('error', () => undefined);
  });
}

// true when stop() called back within `ms`
const stopsWithin = (app: AladoServer, ms: number): Promise<boolean> =>
  Promise.race([
    new Promise<boolean>((resolve) => app.stop(() => resolve(true))),
    pause(ms).then(() => false),
  ]);

describe('stop() with connections that have not sent a request', () => {
  for (const [
    name,
    text,
  ] of [
    [
      'a silent connection',
      '',
    ],
    [
      'half of the request headers',
      'GET /slow HTTP/1.1\r\nHost:',
    ],
  ]) {
    it(`does not wait for ${name}`, async () => {
      const app = new AladoServer(baseOptions(`fix-stop-silent-${text.length}`));
      const port = await listen(app);
      const socket = await connect(port, text);
      await pause(50);
      const stopped = await stopsWithin(app, 1000);
      socket.destroy();
      assert.equal(stopped, true);
    });
  }

  it('still answers the requests that are running, one whose body is arriving included', async () => {
    const app = new AladoServer(baseOptions('fix-stop-silent-running'));
    app.get('/slow', context, async () => {
      await pause(150);
      return { statusCode: 200, body: 'done' };
    });
    app.post('/body', { ...context, options: { allowUnknownFields: true, isHidden: true } }, (req) => ({
      statusCode: 200,
      body: req.body,
    }));
    const port = await listen(app);
    const slow = send(port, { path: '/slow' });
    const upload = await connect(
      port,
      'POST /body HTTP/1.1\r\nHost: a\r\nContent-Type: text/plain\r\nContent-Length: 4\r\n\r\nab',
    );
    let answer = '';
    upload.on('data', (chunk) => (answer += chunk));
    await pause(50);
    const stopped = stopsWithin(app, 1500);
    await pause(50);
    upload.write('cd');
    assert.equal((await slow).text, 'done');
    assert.equal(await stopped, true);
    assert.match(answer, /200 OK[\s\S]*abcd$/);
  });
});
