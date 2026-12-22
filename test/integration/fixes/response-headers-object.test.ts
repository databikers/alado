import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('response headers that are not a plain object', () => {
  it('are an error that names the mistake', async () => {
    const logged: string[] = [];
    const app = new AladoServer(
      baseOptions('fix-headers-object', { logger: { log() {}, error: (e: Error) => logged.push(e.message) } }),
    );
    const cases: Record<string, any> = {
      map: new Map([
        [
          'X-A',
          '1',
        ],
      ]),
      headers: new Headers({ 'X-A': '1' }),
      list: [
        [
          'X-A',
          '1',
        ],
      ],
      text: 'X-A: 1',
    };
    for (const name in cases) {
      app.get(`/${name}`, context(), () => ({ statusCode: 200, headers: cases[name], body: {} }));
    }
    app.get('/converted', context(), () => ({
      statusCode: 200,
      headers: Object.fromEntries(cases.headers.entries()) as Record<string, string>,
      body: {},
    }));
    app.get('/null', context(), () => ({ statusCode: 200, headers: null as any, body: {} }));
    const port = await listen(app);
    try {
      for (const name in cases) {
        logged.length = 0;
        assert.equal((await send(port, { path: `/${name}` })).status, 500, name);
        assert.match(logged[0], /headers that are not a plain object.*Object\.fromEntries/, name);
      }
      assert.equal((await send(port, { path: '/converted' })).headers['x-a'], '1');
      assert.equal((await send(port, { path: '/null' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
