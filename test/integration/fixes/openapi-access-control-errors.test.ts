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
const docs = { enable: true, route: '/docs', info: { title: 'T', version: '1', description: 'd' } };
const documented = async (app: AladoServer) => {
  const port = await listen(app);
  try {
    const r = await send(port, { path: '/docs/swagger.json' });
    assert.equal(r.status, 200, r.text);
    return r.json();
  } finally {
    await close(app);
  }
};

describe('the OpenAPI document of a route with access control', () => {
  it('lists the errors of its rules', async () => {
    const app = new AladoServer(baseOptions('fix-doc-access-control', { openApiDoc: docs }));
    const rule = (message: string) => ({
      inputProperty: 'headers.role',
      expectedValue: message,
      statusCode: 403,
      message,
    });
    app.get(
      '/all',
      context({
        options: {},
        accessControl: [
          rule('Admins only'),
          rule('Owners only'),
        ],
      }),
      () => ({ statusCode: 200 }),
    );
    app.get('/any', context({ options: {}, accessControl: { anyOf: [[rule('Members only')]] } }), () => ({
      statusCode: 200,
    }));
    const { paths } = await documented(app);
    assert.equal(paths['/all'].get.responses['403'].description, 'Admins only; Owners only');
    assert.equal(paths['/any'].get.responses['403'].description, 'Members only');
  });
});
