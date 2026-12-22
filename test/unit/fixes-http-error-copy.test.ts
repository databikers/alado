import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toClientError } from '../../src/request-processor/request-processor';
import { HttpError } from '../../src';

describe('HttpError of another copy of alado', () => {
  it('keeps its status and message', () => {
    const file = require.resolve('../../src/dto/http-error');
    const cached = require.cache[file];
    delete require.cache[file];
    const { HttpError: Other } = require(file);
    require.cache[file] = cached;
    assert.notEqual(Other, HttpError);
    assert.deepEqual(toClientError(new Other(404, 'No such user')), { statusCode: 404, message: 'No such user' });
    assert.deepEqual(toClientError(new HttpError(409, 'Taken')), { statusCode: 409, message: 'Taken' });
    assert.deepEqual(toClientError(Object.assign(new Error('host db-1'), { statusCode: 404 })), {
      statusCode: 500,
      message: 'Internal Server Error',
    });
  });
});
