import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { AladoServer } from '../../../src';
import { baseOptions, listen } from '../../helpers/http';

describe('open connections', () => {
  it('share one close listener and are forgotten when they close', async (t) => {
    const app = new AladoServer(baseOptions('fix-connection-listener'));
    const { server, connections } = app as unknown as { server: net.Server; connections: Set<net.Socket> };
    const port = await listen(app);

    const clients: net.Socket[] = [];
    t.after(async () => {
      clients.forEach((client) => client.destroy());
      await new Promise<void>((resolve) => app.stop(() => resolve()));
    });
    const accepted: net.Socket[] = [];
    for (let i = 0; i < 3; i++) {
      const connection = once(server, 'connection');
      clients.push(net.connect(port, '127.0.0.1'));
      accepted.push((await connection)[0]);
    }
    assert.equal(connections.size, 3);

    // a closure per connection made the garbage collections after many closed connections much longer
    const [
      first,
      ...others
    ] = accepted.map((socket) => socket.rawListeners('close'));
    assert.ok(first.some((listener) => others.every((list) => list.includes(listener))));

    const closed = accepted.map((socket) => once(socket, 'close'));
    clients.forEach((client) => client.destroy());
    await Promise.all(closed);
    assert.equal(connections.size, 0);
  });
});
