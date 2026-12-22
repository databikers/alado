import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../../src';
import { schemaOfValidator } from '../../src/helpers/validate/built-in/validator-schema';

describe('enum() with the values in a list', () => {
  it('is the same as with the values as arguments', () => {
    const roles = [
      'admin',
      'user',
    ] as const;
    const isRole = validate.string().enum(roles).buildSync();
    assert.equal(isRole('admin'), true);
    assert.equal(isRole('guest'), false);
    assert.deepEqual(schemaOfValidator(validate.string().enum(roles).build()), {
      type: 'string',
      enum: [
        'admin',
        'user',
      ],
    });
    assert.equal(validate.string().enum('admin', 'user').buildSync()('user'), true);
    assert.equal(validate.string().enum('admin').buildSync()('admin'), true);
  });
});
