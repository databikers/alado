import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseNumber } from '../../src/helpers/validate/built-in/numeric-input';

describe('integers past Number.MAX_SAFE_INTEGER as text', () => {
  it('are refused in every spelling when a number cannot keep their digits', () => {
    for (const text of [
      '9007199254740993',
      '9007199254740993.0',
      '9007199254740993e0',
      '9007199254740.993e3',
      '-9_007_199_254_740_993.0',
    ]) {
      assert.equal(parseNumber(text), undefined, text);
    }
  });

  it('numbers that keep their digits are accepted', () => {
    assert.equal(parseNumber('1e300'), 1e300);
    assert.equal(parseNumber('1.5e21'), 1.5e21);
    assert.equal(parseNumber('9007199254740991.0'), Number.MAX_SAFE_INTEGER);
    assert.equal(parseNumber('0.1'), 0.1);
    assert.equal(parseNumber('0.0'), 0);
  });
});
