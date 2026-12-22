import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defineRequest, validate, validateProperty } from '../../../src';

class Declared {
  @validateProperty({ handler: validate.string().build(), error: { statusCode: 400, message: 'bad' } })
  name: string = '';
}

describe('@defineRequest with a class that declares nothing', () => {
  it('throws for a class without decorated fields and for a class that is not defined', () => {
    class Plain {
      email: string = '';
    }
    assert.throws(() => defineRequest({ body: Plain }), /Plain of body has no field with @validateProperty/);
    assert.throws(() => defineRequest({ query: undefined as any }), /query should be a DTO class, got undefined/);
  });

  it('accepts a class with fields of its own or of its parent', () => {
    class Child extends Declared {}
    assert.doesNotThrow(() => defineRequest({ body: Declared, query: Child }));
  });
});
