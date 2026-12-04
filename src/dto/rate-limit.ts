/**
 * `serverOptions.rateLimit`: at most `requests` requests from one IP address within `windowMs`
 * milliseconds; a request over the limit is answered with 429 and a Retry-After header.
 */
export type RateLimit = {
  requests: number;
  windowMs: number;
  // false (default): an address has one counter for the whole API. true: one counter per endpoint
  // (method and path as registered), so a busy endpoint does not use up the limit of the others
  perEndpoint?: boolean;
};

/**
 * `Context.rateLimit`, `@rateLimit`: the limit of one route, in place of the server's. It always has
 * a counter of its own (per IP address, for this route), and its requests are not counted for the
 * server's limit. `false` leaves the route without a limit.
 */
export type RouteRateLimit = { requests: number; windowMs: number; perEndpoint?: true } | false;
