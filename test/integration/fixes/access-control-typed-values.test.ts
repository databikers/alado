import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, send } from '../../helpers/http';

const denied = { statusCode: 403, message: 'Forbidden' };
const field = (handler: any): any => ({ validation: { handler, error: { statusCode: 400, message: 'bad' } } });

describe('access-control rules on a field declared with number()', () => {
  let app: AladoServer;
  let port: number;
  const seen: unknown[] = [];

  before(async () => {
    app = new AladoServer(baseOptions('fix-access-control-typed-values'));
    const route = (path: string, rule: object) =>
      app.get(
        path,
        {
          title: 't',
          options: { allowUnknownFields: false, isHidden: true },
          request: { path: { id: field(validate.number().build()), name: field(validate.string().build()) } },
          accessControl: [{ inputProperty: 'path.id', ...denied, ...rule }],
          response: { statusCode: 200, body: {} },
        } as any,
        () => ({ statusCode: 200, body: {} }),
      );
    route('/number/:id', { expectedValue: 5 });
    route('/text/:id', { expectedValue: '5' });
    route('/handler/:id', {
      accessControlHandler: async (value: unknown) => {
        seen.push(value);
        return value === 5;
      },
    });
    route('/transform/:id', { transformInputProperty: (value: any) => value + 1, expectedValue: 6 });
    route('/name/:name', { inputProperty: 'path.name', expectedValue: 'ann' });
    port = await listen(app);
  });

  after(() => close(app));

  it('compare, transform and check the converted value', async () => {
    for (const path of [
      '/number/5',
      '/text/5',
      '/handler/5',
      '/transform/5',
      '/name/ann',
    ]) {
      assert.equal((await send(port, { path })).status, 200, path);
    }
    assert.deepEqual(seen, [5]);
  });

  it('refuse other values', async () => {
    for (const path of [
      '/number/6',
      '/text/6',
      '/handler/6',
      '/transform/6',
      '/name/bob',
      '/number/x',
    ]) {
      assert.equal((await send(port, { path })).status, 403, path);
    }
  });
});
