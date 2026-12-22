import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../../src';
import { schemaOfValidator } from '../../src/helpers/validate/built-in/validator-schema';

describe('min(), max() and length() on an array', () => {
  it('count its items', () => {
    const between = validate.array().min(1).max(2).buildSync();
    assert.equal(between([]), false);
    assert.equal(between([1]), true);
    assert.equal(
      between([
        1,
        2,
        3,
      ]),
      false,
    );
    assert.equal(validate.array().length(1).buildSync()(['a']), true);
    assert.equal(validate.array().length(1).buildSync()([]), false);
    assert.equal(between('ab'), false, 'still an array');
  });

  it('are documented as minItems and maxItems', () => {
    assert.deepEqual(schemaOfValidator(validate.array().min(1).max(5).minItems(2).build()), {
      type: 'array',
      minItems: 2,
      maxItems: 5,
    });
    assert.deepEqual(schemaOfValidator(validate.string().min(1).max(5).build()), {
      type: 'string',
      minLength: 1,
      maxLength: 5,
    });
  });
});
