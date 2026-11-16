import { AccessControlAlternative } from '@dto';
import { injector } from '@injector';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

/**
 * Access control for a route, the same way as @withAuth: every argument is an alternative and any one
 * of them is enough, an array argument is a group of rules that must all pass. `@accessControl([a, b])`
 * needs both (as before), `@accessControl(a, b)` either, `@accessControl([member, owner], admin)` a
 * member who owns the resource, or an admin. Alternatives are tried in order and the first that passes
 * wins; when none does, the request gets the error of the first one. allOf(a, b) is the same as [a, b].
 */
export function accessControl(...alternatives: AccessControlAlternative[]) {
  initializeInjector();
  if (!alternatives.length) {
    throw new Error(`@accessControl needs at least one rule`);
  }
  return function (...args: any[]) {
    const [
      controller,
      method,
    ] = args;
    const key = memberKey(controller, method);
    assertNotRegistered(key, 'accessControl');
    assertDeclaredOnce(key, 'accessControl');
    // one list of rules is kept as it is, so such a route is configured exactly as before
    injector.injected.accessControlMapping[key] =
      alternatives.length === 1 && Array.isArray(alternatives[0]) ? alternatives[0] : { anyOf: alternatives };
  };
}
