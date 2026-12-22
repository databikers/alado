import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, send, sendJson } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

const error = { statusCode: 400, message: 'bad' };
const field = (handler: any) => ({ validation: { handler, error } });

describe('when() and match() on a field of the request', () => {
  it('look at the other fields of the same part', async () => {
    const app = new AladoServer(baseOptions('fix-when-on-field'));
    const contact = validate
      .string()
      .when('type', 'email', validate.string().email().buildSync(), validate.string().regex(/^\d+$/).buildSync())
      .required();
    const amount = validate
      .number()
      .match('plan', { '1': validate.number().max(10).build(), '2': validate.number().max(100).build() });
    const handler = (req: any) => ({ statusCode: 200, body: { ...req.body, ...req.query } });
    for (const [
      path,
      built,
    ] of [
      [
        '/async',
        contact.build(),
      ],
      [
        '/sync',
        contact.buildSync(),
      ],
    ] as const) {
      app.post(
        path,
        context({ request: { body: { contact: field(built), type: field(validate.string().build()) } } }),
        handler,
      );
    }
    app.get(
      '/query',
      context({ request: { query: { amount: field(amount.build()), plan: field(validate.number().build()) } } }),
      handler,
    );
    const second: unknown[] = [];
    app.get(
      '/own',
      context({
        request: {
          query: {
            a: field(function (...args: unknown[]) {
              second.push(args.length);
              return true;
            }),
          },
        },
      }),
      handler,
    );
    const port = await listen(app);
    const post = async (path: string, body: unknown) => (await sendJson(port, 'POST', path, body)).status;
    try {
      for (const path of [
        '/async',
        '/sync',
      ]) {
        assert.equal(await post(path, { type: 'email', contact: 'not-an-email' }), 400);
        assert.equal(await post(path, { type: 'email', contact: 'a@b.com' }), 200);
        assert.equal(await post(path, { type: 'phone', contact: '123' }), 200);
        assert.equal(await post(path, { type: 'phone', contact: 'a@b.com' }), 400);
      }
      assert.equal((await send(port, { path: '/query?plan=1&amount=11' })).status, 400);
      assert.equal((await send(port, { path: '/query?plan=2&amount=11' })).status, 200);
      assert.equal((await send(port, { path: '/own?a=1' })).status, 200);
      assert.deepEqual(second, [1], 'a handler of your own gets the value alone');
    } finally {
      await close(app);
    }
  });
});
