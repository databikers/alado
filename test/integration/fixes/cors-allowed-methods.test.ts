import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions } from '../../helpers/http';

describe('cors.allowedMethods', () => {
  it('is refused: it was accepted and did nothing', () => {
    assert.throws(
      () =>
        new AladoServer(baseOptions('fix-allowed-methods', { cors: { enable: true, allowedMethods: ['GET'] } as any })),
      /cors\.allowedMethods is not an option: a path allows the methods it has routes for/,
    );
  });
});
