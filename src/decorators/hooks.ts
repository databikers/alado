import { RouteHooks } from '@dto';
import { injector } from '@injector';
import { compileHooks, routeHookNames } from '@helper';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

/**
 * Hooks of one route: `@hooks({ beforeHandler, beforeSend, onFinished })`, each a function or a
 * list. They run after the server's hooks of the same kind (`serverOptions.hooks`). onRequest is
 * not among them: it runs before a route is known.
 */
export function hooks(routeHooks: RouteHooks) {
  initializeInjector();
  // checked where the decorator is written, so the error points at the controller
  compileHooks(routeHooks, '@hooks', routeHookNames);
  return function (...args: any[]) {
    const [
      controller,
      method,
    ] = args;
    const key = memberKey(controller, method);
    assertNotRegistered(key, 'hooks');
    assertDeclaredOnce(key, 'hooks');
    injector.injected.hooksMapping[key] = routeHooks;
  };
}
