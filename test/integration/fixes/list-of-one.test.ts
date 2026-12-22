import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, validate } from '../../../src';
import { baseOptions, close, listen, multipart, send, sendJson } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

const error = { statusCode: 400, message: 'bad' };
const ids = { validation: { handler: validate.array().items(validate.number().build()).build(), error } };

describe('an array() field with one value in a query or a form', () => {
  it('is a list of one', async () => {
    const app = new AladoServer(baseOptions('fix-list-of-one'));
    app.get('/q', context({ request: { query: { ids } } }), (req) => ({ statusCode: 200, body: req.query }));
    app.post('/f', context({ request: { body: { ids } } }), (req) => ({ statusCode: 200, body: req.body }));
    const port = await listen(app);
    const form = (body: string) =>
      send(port, {
        method: 'POST',
        path: '/f',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
    try {
      assert.deepEqual((await send(port, { path: '/q?ids=1' })).json(), { ids: [1] });
      assert.deepEqual((await send(port, { path: '/q?ids=1&ids=2' })).json(), {
        ids: [
          1,
          2,
        ],
      });
      assert.equal((await send(port, { path: '/q?ids=x' })).status, 400);
      assert.deepEqual((await form('ids=7')).json(), { ids: [7] });
      const { body, contentType } = multipart([{ name: 'ids', value: '7' }]);
      const upload = await send(port, { method: 'POST', path: '/f', headers: { 'Content-Type': contentType }, body });
      assert.deepEqual(upload.json(), { ids: [7] });
      assert.equal((await form('ids=')).status, 400, 'an empty field is no list');
      assert.equal((await sendJson(port, 'POST', '/f', { ids: '7' })).status, 400, 'JSON has types of its own');
    } finally {
      await close(app);
    }
  });
});
