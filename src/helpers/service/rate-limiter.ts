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

type Entry = {
  // the window the counts belong to: Math.floor(time / windowMs)
  index: number;
  current: number;
  // the count of the window before `index`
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
  public hit(key: string, now: number = Date.now()): number {
    const windowMs: number = this.windowMs;
    const index: number = Math.floor(now / windowMs);
    const elapsed: number = now - index * windowMs;
    let entry: Entry | undefined = this.entries.get(key);
    if (entry === undefined) {
      this.makeRoom(index);
      entry = { index, current: 0, previous: 0 };
      this.entries.set(key, entry);
    } else if (entry.index !== index) {
      entry.previous = entry.index === index - 1 ? entry.current : 0;
      entry.current = 0;
      entry.index = index;
    }
    const { requests } = this;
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

  private makeRoom(index: number): void {
    if (index !== this.swept) {
      this.swept = index;
      for (const [
        key,
        entry,
      ] of this.entries) {
        if (entry.index < index - 1) {
          this.entries.delete(key);
        }
      }
    }
    if (this.entries.size >= this.maxKeys) {
      const first = this.entries.keys().next();
      if (!first.done) {
        this.entries.delete(first.value);
      }
    }
  }
}
