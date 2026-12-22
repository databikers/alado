import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../../src/helpers';

describe('removing unused rate-limit entries', () => {
  it('is spread over new keys instead of one pass over every key', () => {
    const limiter = new RateLimiter(5, 1000, 200_000);
    for (let i = 0; i < 100_000; i++) {
      limiter.hit(`old-${i}`, 1000);
    }
    assert.equal(limiter.size, 100_000);
    // two windows later: the old entries are unused. No single new key pays for all of them
    // (counted, not timed: a pause of the garbage collector is longer than a batch)
    let most = 0;
    for (let i = 0; i < 150; i++) {
      const before = limiter.size;
      limiter.hit(`new-${i}`, 3500 + i);
      most = Math.max(most, before + 1 - limiter.size);
    }
    assert.ok(most <= 1000, `one hit removed ${most} entries`);
    // 150 new keys visited 150 000 entries: all old ones are gone
    assert.equal(limiter.size, 150);
  });

  it('keeps counting the clients it keeps while a pass is under way', () => {
    const limiter = new RateLimiter(2, 1000, 200_000);
    for (let i = 0; i < 5000; i++) {
      limiter.hit(`old-${i}`, 1000);
    }
    assert.equal(limiter.hit('client', 3000), 0);
    assert.equal(limiter.hit('client', 3001), 0);
    assert.ok(limiter.hit('client', 3002) > 0);
    for (let i = 0; i < 10; i++) {
      limiter.hit(`new-${i}`, 3003);
    }
    assert.ok(limiter.hit('client', 3004) > 0, 'its count was kept');
  });
});
