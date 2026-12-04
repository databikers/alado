import { RouteRateLimit } from '@dto';
import { injector } from '@injector';
import { compileRateLimit } from '@helper';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

/**
 * The rate limit of one route, in place of the server's (`serverOptions.rateLimit`):
 * `@rateLimit({ requests: 5, windowMs: 60_000 })` lets one IP address call this route 5 times a
 * minute, counted for this route alone. `@rateLimit(false)` leaves the route without a limit.
 */
export function rateLimit(limit: RouteRateLimit) {
  initializeInjector();
  // checked where the decorator is written, so the error points at the controller
  compileRateLimit(limit, '@rateLimit', true);
  if (limit === undefined) {
    throw new Error(`@rateLimit needs a limit ({ requests, windowMs }) or false`);
  }
  return function (...args: any[]) {
    const [
      controller,
      method,
    ] = args;
    const key = memberKey(controller, method);
    assertNotRegistered(key, 'rateLimit');
    assertDeclaredOnce(key, 'rateLimit');
    injector.injected.rateLimitMapping[key] = limit;
  };
}
