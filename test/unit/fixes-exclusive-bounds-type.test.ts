import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PropertyDocumentation, documentProperty } from '../../src';

// compiled with the tests: OpenAPI 3.0 wants booleans here
const price: PropertyDocumentation = {
  schema: { type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 100, exclusiveMaximum: true },
};

describe('exclusiveMinimum and exclusiveMaximum in @documentProperty', () => {
  it('are booleans', () => {
    assert.doesNotThrow(() => documentProperty(price));
  });
});
