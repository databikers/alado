import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../../src/helpers/service/rate-limiter';

describe('a rate limit of one request', () => {
  it('lets a client through that waits for windowMs', () => {
    const limiter = new RateLimiter(1, 1000);
    for (let i = 0; i < 20; i++) {
      assert.equal(limiter.hit('a', 5000 + i * 1050), 0, `call ${i}`);
    }
  });

  it('refuses a second request within windowMs, also across two windows', () => {
    const limiter = new RateLimiter(1, 60000);
    assert.equal(limiter.hit('a', 119000), 0);
    assert.equal(limiter.hit('a', 121000), 58);
    assert.equal(limiter.hit('a', 178999), 1);
    assert.equal(limiter.hit('a', 179000), 0);
    assert.equal(limiter.hit('b', 179000), 0);
  });
});
