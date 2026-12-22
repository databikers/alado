import { RateLimit } from '@dto';

// how many addresses one limit counts at a time: each is an entry in memory
export const defaultRateLimitMaxKeys: number = 100_000;

const allowedKeys: readonly string[] = [
  'requests',
  'windowMs',
  'perEndpoint',
];

/**
 * Checks a rate limit when the server or a route is defined. Returns it, `false` for a route that
 * is exempt, or undefined when there is none. A name that is not an option is refused: a typo
 * (`window`, `request`) would otherwise leave a limit that is not the one written.
 */
export function compileRateLimit(
  value: unknown,
  where: string,
  forRoute: boolean = false,
): RateLimit | false | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === false) {
    return forRoute ? false : undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(
      `${where} should be ${forRoute ? 'false or ' : ''}an object: { requests, windowMs${forRoute ? '' : ', perEndpoint'} }`,
    );
  }
  for (const name of Object.keys(value)) {
    if (!allowedKeys.includes(name)) {
      throw new Error(`${where}.${name} is not an option: use ${allowedKeys.join(', ')}`);
    }
  }
  const { requests, windowMs, perEndpoint } = value as Record<string, unknown>;
  if (typeof requests !== 'number' || !Number.isInteger(requests) || requests < 1) {
    throw new Error(`${where}.requests should be a whole number of requests, 1 or more`);
  }
  if (typeof windowMs !== 'number' || !Number.isFinite(windowMs) || windowMs < 1) {
    throw new Error(`${where}.windowMs should be a number of milliseconds, 1 or more`);
  }
  if (perEndpoint !== undefined && typeof perEndpoint !== 'boolean') {
    throw new Error(`${where}.perEndpoint should be a boolean`);
  }
  if (forRoute && perEndpoint === false) {
    throw new Error(`${where}.perEndpoint cannot be false: the limit of a route always has a counter of its own`);
  }
  return { requests, windowMs, perEndpoint: perEndpoint === true };
}

/**
 * Who a request is counted for: its IP address, an IPv6 address by its /64 network. A provider
 * gives one customer a whole /64 (or more), so counting single addresses would let a client take a
 * new one for every request. An IPv4 address written as IPv6 (::ffff:203.0.113.7) is that IPv4 address.
 */
export function rateLimitClient(ip: string | undefined): string {
  if (!ip) {
    return 'unknown';
  }
  if (ip.indexOf(':') === -1) {
    return ip;
  }
  const zone: number = ip.indexOf('%');
  const address: string = (zone === -1 ? ip : ip.slice(0, zone)).toLowerCase();
  if (address.indexOf('.') !== -1) {
    const mapped: number = address.lastIndexOf(':');
    if (address.startsWith('::ffff:')) {
      return address.slice(mapped + 1);
    }
  }
  const gap: number = address.indexOf('::');
  let groups: string[];
  if (gap === -1) {
    groups = address.split(':');
  } else {
    const head: string[] = gap === 0 ? [] : address.slice(0, gap).split(':');
    const tail: string[] = gap + 2 >= address.length ? [] : address.slice(gap + 2).split(':');
    // an embedded IPv4 address at the end stands for two groups
    const tailGroups: number = tail.length + (tail.length && tail[tail.length - 1].indexOf('.') !== -1 ? 1 : 0);
    groups = [
      ...head,
      ...new Array(Math.max(0, 8 - head.length - tailGroups)).fill('0'),
      ...tail,
    ];
  }
  let network: string = '';
  for (let i: number = 0; i < 4; i++) {
    // without leading zeros, so "2001:0db8::" and "2001:db8::" are one network
    network += `${i ? ':' : ''}${(groups[i] || '0').replace(/^0+(?=.)/, '')}`;
  }
  return `${network}::/64`;
}

/**
 * Milliseconds on a clock that never goes back. Date.now() follows the system clock, which NTP or an
 * administrator can set back: every count then belonged to a window "in the future" and was reset,
 * letting every client through again.
 */
const monotonicNow = (): number => performance.timeOrigin + performance.now();

// entries visited per new key while a removal pass is spread out (see makeRoom)
const SWEEP_BATCH: number = 1000;

type Entry = {
  // the window the counts belong to: Math.floor(time / windowMs)
  index: number;
  current: number;
  // the count of the window before `index`; for a limit of one request, when the last one was let through
  previous: number;
};

/**
 * A sliding window counter per key. Time is cut into windows of windowMs; a key has the count of
 * the current window and of the one before, and the requests of the last windowMs are estimated as
 * `previous * (the part of the previous window still inside the last windowMs) + current`. That
 * needs two numbers per key and no timer, and it does not let twice the limit through around the
 * turn of a window, as counting whole windows does.
 *
 * Memory is bounded: entries not used for two windows are removed once per window, when a new key
 * arrives, and above maxKeys the key that came first is dropped to make room.
 */
export class RateLimiter {
  public readonly requests: number;
  public readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly entries: Map<string, Entry> = new Map<string, Entry>();
  // the window in which unused entries were last removed
  private swept: number = -1;
  // a removal pass still under way: where it is in the entries, and the window it removes for
  private sweeping?: {
    entries: IterableIterator<
      [
        string,
        Entry,
      ]
    >;
    index: number;
  };

  constructor(requests: number, windowMs: number, maxKeys: number = defaultRateLimitMaxKeys) {
    this.requests = requests;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  public get size(): number {
    return this.entries.size;
  }

  /**
   * Counts a request of `key` and returns 0, or, when it is over the limit, does not count it and
   * returns the whole seconds after which a request would be let through (at least 1).
   */
  public hit(key: string, now: number = monotonicNow()): number {
    const windowMs: number = this.windowMs;
    const index: number = Math.floor(now / windowMs);
    const elapsed: number = now - index * windowMs;
    let entry: Entry | undefined = this.entries.get(key);
    if (entry === undefined) {
      this.makeRoom(index);
      entry = { index, current: 0, previous: this.requests === 1 ? -Infinity : 0 };
      this.entries.set(key, entry);
    }
    const { requests } = this;
    if (requests === 1) {
      // one number holds the exact answer. The estimate below would refuse the request until the whole
      // previous window has left, up to twice windowMs after the last one: a client calling just slower
      // than the limit got 429 on every second call
      entry.index = index;
      const waitMs: number = entry.previous + windowMs - now;
      if (waitMs <= 0) {
        entry.previous = now;
        return 0;
      }
      return Math.max(1, Math.ceil(waitMs / 1000));
    }
    if (entry.index !== index) {
      entry.previous = entry.index === index - 1 ? entry.current : 0;
      entry.current = 0;
      entry.index = index;
    }
    if (entry.previous * (1 - elapsed / windowMs) + entry.current + 1 <= requests) {
      entry.current++;
      return 0;
    }
    let waitMs: number;
    if (entry.current + 1 <= requests) {
      // the previous window still weighs too much: until enough of it has left the last windowMs
      waitMs = windowMs * (1 - (requests - 1 - entry.current) / entry.previous) - elapsed;
    } else {
      // this window alone is full: to its end, then until enough of it has left
      waitMs = windowMs - elapsed + windowMs * (1 - (requests - 1) / entry.current);
    }
    return Math.max(1, Math.ceil(waitMs / 1000));
  }

  /** Removes entries unused since before window `index - 1`, at most `limit`; true when done. */
  private sweepFrom(
    entries: IterableIterator<
      [
        string,
        Entry,
      ]
    >,
    index: number,
    limit: number,
  ): boolean {
    for (let visited: number = 0; visited < limit; visited++) {
      const next: IteratorResult<
        [
          string,
          Entry,
        ]
      > = entries.next();
      if (next.done) {
        return true;
      }
      const [
        key,
        entry,
      ] = next.value;
      if (entry.index < index - 1) {
        this.entries.delete(key);
      }
    }
    return false;
  }

  private makeRoom(index: number): void {
    if (index !== this.swept) {
      this.swept = index;
      if (this.entries.size <= SWEEP_BATCH) {
        this.sweepFrom(this.entries.entries(), index, Infinity);
        this.sweeping = undefined;
      } else {
        // one pass over 100 000 keys blocked the event loop for about 16 ms, once per window: the
        // pass is spread over the new keys that arrive, a batch each
        this.sweeping = { entries: this.entries.entries(), index };
      }
    }
    if (this.sweeping !== undefined && this.sweepFrom(this.sweeping.entries, this.sweeping.index, SWEEP_BATCH)) {
      this.sweeping = undefined;
    }
    if (this.entries.size >= this.maxKeys) {
      const first = this.entries.keys().next();
      if (!first.done) {
        this.entries.delete(first.value);
      }
    }
  }
}
