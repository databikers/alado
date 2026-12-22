import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseProperties, parseProperty } from '../../src/cli/properties';

describe('property names given to alado create dto', () => {
  it('are kept as they are', () => {
    assert.deepEqual(
      parseProperties('userID,user_name,URL,_id,iPhone,user-name').map((spec) => spec.name),
      [
        'userID',
        'user_name',
        'URL',
        '_id',
        'iPhone',
        'userName',
      ],
    );
  });

  it('still give a type', () => {
    assert.equal(parseProperty('created_at').type, 'date');
    assert.equal(parseProperty('homepageURL').type, 'url');
    assert.equal(parseProperty('URL').type, 'url');
    assert.equal(parseProperty('is_active').type, 'boolean');
    assert.equal(parseProperty('_id').type, 'string');
  });

  it('that alado removes from request bodies are refused', () => {
    assert.throws(() => parseProperty('constructor'), /cannot be the name of a property/);
    assert.throws(() => parseProperty('__proto__!'), /cannot be the name of a property/);
  });
});
