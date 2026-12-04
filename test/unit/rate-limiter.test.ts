import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, compileRateLimit, rateLimitClient } from '../../src/helpers';

describe('RateLimiter', () => {
  it('lets `requests` through per window and refuses the next, per key', () => {
    const limiter = new RateLimiter(3, 1000);
    const t = 10_000;
    assert.deepEqual(
      [
        limiter.hit('a', t),
        limiter.hit('a', t + 1),
        limiter.hit('a', t + 2),
      ],
      [
        0,
        0,
        0,
      ],
    );
    assert.equal(limiter.hit('a', t + 3), 2, 'this window to its end, then until one request has left');
    assert.equal(limiter.hit('b', t + 3), 0, 'another key has its own count');
  });

  it('does not let twice the limit through around the turn of a window', () => {
    const limiter = new RateLimiter(10, 1000);
    for (let i = 0; i < 10; i++) {
      assert.equal(limiter.hit('a', 10_900 + i), 0);
    }
    // right after the turn the whole previous window still counts: none of a second burst gets through
    let allowed = 0;
    for (let i = 0; i < 10; i++) {
      allowed += limiter.hit('a', 11_000 + i) === 0 ? 1 : 0;
    }
    assert.equal(allowed, 0);
    // a tenth of a window on, a tenth of the previous ten has left: one request
    for (let i = 0; i < 10; i++) {
      allowed += limiter.hit('a', 11_100 + i) === 0 ? 1 : 0;
    }
    assert.equal(allowed, 1);
    // half a window on, half of them have left: five in this window, the one above included
    for (let i = 0; i < 10; i++) {
      allowed += limiter.hit('a', 11_500 + i) === 0 ? 1 : 0;
    }
    assert.equal(allowed, 5);
  });

  it('does not count a refused request, and forgets a key after two windows', () => {
    const limiter = new RateLimiter(2, 1000);
    assert.equal(limiter.hit('a', 5000), 0);
    assert.equal(limiter.hit('a', 5001), 0);
    for (let i = 0; i < 50; i++) {
      assert.ok(limiter.hit('a', 5002 + i) > 0);
    }
    // had the refused ones been counted, the key would stay blocked through the next window
    assert.equal(limiter.hit('a', 6600), 0);
    assert.equal(limiter.hit('a', 8000), 0);
    assert.equal(limiter.hit('a', 8001), 0);
    assert.ok(limiter.hit('a', 8002) > 0);
  });

  it('answers with the seconds after which a request is let through', () => {
    const limiter = new RateLimiter(60, 60_000);
    const t = 600_000;
    for (let i = 0; i < 60; i++) {
      assert.equal(limiter.hit('a', t + i), 0);
    }
    const retryAfter = limiter.hit('a', t + 1000);
    assert.equal(retryAfter, 60, '59 s to the end of the window, 1 s more for one request to leave');
    assert.ok(limiter.hit('a', t + (retryAfter - 2) * 1000) > 0, 'still refused before that');
    assert.equal(limiter.hit('a', t + 1000 + retryAfter * 1000), 0, 'let through after it');
    // a long window never gives 0 seconds
    assert.equal(new RateLimiter(1, 10).hit('a', 5) || new RateLimiter(1, 10).hit('a', 5), 0);
    const short = new RateLimiter(1, 10);
    short.hit('a', 100);
    assert.equal(short.hit('a', 101), 1);
  });

  it('keeps memory bounded: unused keys are removed, and above maxKeys the first key makes room', () => {
    const limiter = new RateLimiter(5, 1000, 3);
    limiter.hit('a', 1000);
    limiter.hit('b', 1001);
    limiter.hit('c', 1002);
    assert.equal(limiter.size, 3);
    limiter.hit('d', 1003);
    assert.equal(limiter.size, 3, 'the first key was dropped for the new one');
    // two windows later the old keys are gone when a new one arrives
    limiter.hit('e', 3500);
    assert.equal(limiter.size, 1);
  });
});

describe('rateLimitClient', () => {
  it('counts an IPv4 address as it is, also written as IPv6', () => {
    assert.equal(rateLimitClient('203.0.113.7'), '203.0.113.7');
    assert.equal(rateLimitClient('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(rateLimitClient('::FFFF:203.0.113.7'), '203.0.113.7');
  });

  it('counts an IPv6 address by its /64 network, however it is written', () => {
    const network = '2001:db8:1:2::/64';
    for (const address of [
      '2001:db8:1:2::1',
      '2001:db8:1:2:aaaa:bbbb:cccc:dddd',
      '2001:0DB8:0001:0002:0000:0000:0000:0001',
      '2001:db8:1:2:0:0:0:1%eth0',
    ]) {
      assert.equal(rateLimitClient(address), network, address);
    }
    assert.equal(rateLimitClient('2001:db8:1:3::1'), '2001:db8:1:3::/64');
    assert.equal(rateLimitClient('::1'), '0:0:0:0::/64');
    assert.equal(rateLimitClient('2001:db8::'), '2001:db8:0:0::/64');
    assert.equal(rateLimitClient('fe80::1:2:3:4'), 'fe80:0:0:0::/64');
    assert.equal(rateLimitClient('64:ff9b::192.0.2.1'), '64:ff9b:0:0::/64');
  });

  it('has one key for requests without an address', () => {
    assert.equal(rateLimitClient(undefined), 'unknown');
    assert.equal(rateLimitClient(''), 'unknown');
  });
});

describe('compileRateLimit', () => {
  it('returns the limit, with perEndpoint false unless set', () => {
    assert.deepEqual(compileRateLimit({ requests: 100, windowMs: 60_000 }, 'x'), {
      requests: 100,
      windowMs: 60_000,
      perEndpoint: false,
    });
    assert.deepEqual(compileRateLimit({ requests: 1, windowMs: 1, perEndpoint: true }, 'x'), {
      requests: 1,
      windowMs: 1,
      perEndpoint: true,
    });
    assert.equal(compileRateLimit(undefined, 'x'), undefined);
    assert.equal(compileRateLimit(false, 'x'), undefined, 'no limit for the server');
    assert.equal(compileRateLimit(false, 'x', true), false, 'a route without a limit');
  });

  it('refuses a limit that cannot work', () => {
    const refused: [
      unknown,
      RegExp,
    ][] = [
      [
        5,
        /^Error: x should be an object: \{ requests, windowMs, perEndpoint \}$/,
      ],
      [
        null,
        /x should be an object/,
      ],
      [
        [],
        /x should be an object/,
      ],
      [
        { windowMs: 1000 },
        /^Error: x\.requests should be a whole number of requests, 1 or more$/,
      ],
      [
        { requests: 0, windowMs: 1000 },
        /x\.requests should be a whole number/,
      ],
      [
        { requests: 1.5, windowMs: 1000 },
        /x\.requests should be a whole number/,
      ],
      [
        { requests: '10', windowMs: 1000 },
        /x\.requests should be a whole number/,
      ],
      [
        { requests: 10 },
        /^Error: x\.windowMs should be a number of milliseconds, 1 or more$/,
      ],
      [
        { requests: 10, windowMs: 0 },
        /x\.windowMs should be a number of milliseconds/,
      ],
      [
        { requests: 10, windowMs: Infinity },
        /x\.windowMs should be a number of milliseconds/,
      ],
      [
        { requests: 10, windowMs: 1000, perEndpoint: 'yes' },
        /^Error: x\.perEndpoint should be a boolean$/,
      ],
      [
        { requests: 10, window: 1000 },
        /^Error: x\.window is not an option: use requests, windowMs, perEndpoint$/,
      ],
    ];
    for (const [
      value,
      message,
    ] of refused) {
      assert.throws(() => compileRateLimit(value, 'x'), message);
    }
    assert.throws(
      () => compileRateLimit({ requests: 10, windowMs: 1000, perEndpoint: false }, 'x', true),
      /x\.perEndpoint cannot be false: the limit of a route always has a counter of its own/,
    );
    assert.throws(
      () => compileRateLimit(true, 'x', true),
      /^Error: x should be false or an object: \{ requests, windowMs \}$/,
    );
  });
});
