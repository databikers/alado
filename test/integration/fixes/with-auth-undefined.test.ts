import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { allOf, withAuth } from '../../../src';

const strategy: any = {
  inputProperty: 'headers.authorization',
  outputProperty: 'auth.user',
  handler: () => null,
  error: { statusCode: 401, message: 'Unauthorized' },
};
const missing: any = undefined;

describe('@withAuth with a strategy that is not defined', () => {
  it('throws instead of leaving the route without authentication', () => {
    assert.throws(() => withAuth(missing), /argument 1 is a strategy that is not defined/);
    assert.throws(() => withAuth(null as any), /not defined/);
    assert.throws(() => withAuth(strategy, missing), /argument 2 is a strategy/);
    assert.throws(() => withAuth(allOf(strategy, missing)), /argument 1 has a strategy that is not defined/);
  });

  it('accepts strategies and groups as before', () => {
    assert.doesNotThrow(() => withAuth(strategy, allOf(strategy, { ...strategy })));
  });
});
