import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, Request, validate } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

// compiled with the tests: a number() path parameter is a number in the handler
const next = (req: Request): number => {
  const id: number = req.path!.id;
  return id + 1;
};

describe('a path parameter validated with number()', () => {
  it('is a number in the type of the request too', async () => {
    const app = new AladoServer(baseOptions('fix-path-number'));
    const id = { validation: { handler: validate.number().build(), error: { statusCode: 400, message: 'bad' } } };
    app.get('/x/:id', context({ request: { path: { id } } }), (req) => ({
      statusCode: 200,
      body: { next: next(req) },
    }));
    const port = await listen(app);
    try {
      assert.deepEqual((await send(port, { path: '/x/7' })).json(), { next: 8 });
    } finally {
      await close(app);
    }
  });
});
