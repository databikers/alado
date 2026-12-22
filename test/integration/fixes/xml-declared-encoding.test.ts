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

describe('an XML body in the encoding its declaration names', () => {
  it('is refused with 415 when it is not UTF-8, instead of read as garbage', async () => {
    const app = new AladoServer(baseOptions('fix-xml-encoding'));
    app.post('/x', context({ options: { allowUnknownFields: true, isHidden: true } }), (req) => ({
      statusCode: 200,
      body: req.body,
    }));
    const port = await listen(app);
    const post = (text: string, encoding: BufferEncoding) =>
      send(port, {
        method: 'POST',
        path: '/x',
        headers: { 'Content-Type': 'application/xml' },
        body: Buffer.from(text, encoding),
      });
    const latin1 = '<?xml version="1.0" encoding="ISO-8859-1"?>';
    try {
      const refused = await post(`${latin1}<a>caf\u00e9</a>`, 'latin1');
      assert.equal(refused.status, 415);
      assert.deepEqual(refused.json(), { message: 'Unsupported charset' });
      assert.deepEqual((await post(`${latin1}<a>cafe</a>`, 'latin1')).json(), { a: 'cafe' });
      const utf8 = await post('<?xml version="1.0" encoding="UTF-8"?><a>caf\u00e9</a>', 'utf8');
      assert.deepEqual(utf8.json(), { a: 'caf\u00e9' });
    } finally {
      await close(app);
    }
  });
});
