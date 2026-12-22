import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions } from '../../helpers/http';

const context = (extra: object = {}): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});

describe('mimetypes that could never match a file', () => {
  const error = { statusCode: 400, message: 'bad' };
  const register = (mimetypes: string[]) => () =>
    new AladoServer(baseOptions('fix-mimetypes')).post(
      '/x',
      context({
        request: {
          files: { doc: { mimetypes, maxSize: 10, requiredError: error, maxSizeError: error, mimetypeError: error } },
        },
      }),
      () => ({ statusCode: 200 }),
    );

  it('are refused when the route is registered', () => {
    assert.throws(register(['image/*']), /"image\/\*" is not a media type such as image\/png/);
    assert.throws(
      register([
        'text/csv',
        'text/plain; charset=utf-8',
      ]),
      /"text\/plain; charset=utf-8" is not a media type/,
    );
    assert.throws(register(['png']), /is not a media type/);
    assert.doesNotThrow(
      register([
        'image/svg+xml',
        'Image/PNG',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ]),
    );
  });
});
