import { AccessControlConfig, AuthAlternative, RequestAuthentication } from '@dto';
import { injector } from '@injector';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

/**
 * Authentication for a route. Every argument is an alternative and any one of them is enough:
 * `@withAuth(bearer, apiKey)` lets in a valid bearer token or a valid API key. An array argument is
 * a group whose strategies must all pass: `@withAuth([apiKey, bearer])` needs both, and
 * `@withAuth([apiKey, bearer], basic)` needs both of them or basic. Alternatives are tried in order
 * and the first that passes wins; see allOf() for a group that is harder to misread. `@withAuth(false)`
 * leaves a route open whose @controller has auth.
 */
export function withAuth(...strategies: AuthAlternative[] | [false]) {
  initializeInjector();
  const open: boolean = strategies.length === 1 && strategies[0] === false;
  const alternatives: AuthAlternative[] = open ? [] : (strategies as AuthAlternative[]);
  // an import cycle gives undefined where the strategy is meant to be: the route was registered without
  // any authentication, open to every request. Refused where the decorator is written
  alternatives.forEach((alternative: unknown, i: number) => {
    const missing: boolean = Array.isArray(alternative)
      ? alternative.some((strategy: unknown) => !strategy)
      : !alternative;
    if (missing) {
      throw new Error(
        `@withAuth: argument ${i + 1} ${Array.isArray(alternative) ? 'has a strategy that' : 'is a strategy that'} is ` +
          `not defined (an import cycle, or a name the module does not export?): the route would have no authentication`,
      );
    }
  });
  return function (...args: any[]) {
    const [
      controller,
      method,
    ] = args;
    const key = memberKey(controller, method);
    assertNotRegistered(key, 'withAuth');
    assertDeclaredOnce(key, 'withAuth');
    if (open) {
      injector.injected.authMapping[key] = false;
      return;
    }
    // one strategy is kept as it is, so a route with a single one is configured exactly as before
    injector.injected.authMapping[key] =
      alternatives.length === 1 && !Array.isArray(alternatives[0]) ? alternatives[0] : alternatives;
  };
}

/**
 * A group that must all pass, the same as an array: `@withAuth(allOf(apiKey, bearer))` is
 * `@withAuth([apiKey, bearer])` and `@accessControl(allOf(member, owner), admin)` is
 * `@accessControl([member, owner], admin)`. Spelled out, it cannot be confused with
 * `@withAuth(apiKey, bearer)` (either one), which is what `@withAuth(...[apiKey, bearer])` silently becomes.
 */
export function allOf<T extends RequestAuthentication | AccessControlConfig<any>>(...items: T[]): T[] {
  return items;
}
