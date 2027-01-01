import { AladoConfigurationError, ContextAuth } from '@dto';
import { authStrategies, clearRoutePath } from '@helper';
import { memberKey } from './class-key';
import { isRegistered } from './registered-members';

/** What the routes of a controller share. */
export type ControllerOptions = {
  // for every route without a @withAuth of its own: one strategy, a list of alternatives ([a, b]: either
  // one) or a list with a group ([[a, b]]: both), as Context.auth. @withAuth(false) leaves a route open
  auth?: ContextAuth;
  // before the tags of the route
  tags?: string[];
};

export type ControllerConfig = ControllerOptions & { prefix: string };

const configs: WeakMap<object, ControllerConfig> = new WeakMap();

const optionNames: readonly string[] = [
  'auth',
  'tags',
];

/**
 * A path in front of every route of a controller, and what they share:
 * `@controller('/v1/users', { auth: bearer, tags: ['users'] })`.
 */
export function controller(prefix: string, options: ControllerOptions = {}) {
  // checked where the decorator is written, so the error points at the controller
  if (typeof prefix !== 'string') {
    throw new Error(`@controller needs the path of the controller, got ${String(prefix)}`);
  }
  for (const name of Object.keys(options)) {
    if (!optionNames.includes(name)) {
      throw new Error(`@controller('${prefix}'): "${name}" is not an option: use ${optionNames.join(' or ')}`);
    }
  }
  const { auth, tags } = options;
  // an import cycle gives undefined where the strategy is meant to be: every route would be open
  if ('auth' in options && (!auth || !authStrategies(auth).length || authStrategies(auth).some((one) => !one))) {
    throw new Error(
      `@controller('${prefix}'): auth is not defined, or has a strategy that is not (an import cycle, or a name the ` +
        `module does not export?): the routes would have no authentication`,
    );
  }
  if (tags !== undefined && (!Array.isArray(tags) || tags.some((tag: unknown) => typeof tag !== 'string'))) {
    throw new Error(`@controller('${prefix}'): tags should be a list of strings`);
  }
  // a base class of controllers may be abstract
  return function (target: abstract new (...args: any[]) => any): void {
    if (configs.has(target)) {
      throw new AladoConfigurationError(
        'DECORATOR_REPEATED',
        `@controller is applied more than once on ${target.name}: a controller has one path`,
      );
    }
    // a class decorator runs after those of the methods: on an application that exists they have
    // registered their routes by now, without the prefix and without the auth
    const registered: string | undefined = Object.getOwnPropertyNames(target.prototype).find((method: string) =>
      isRegistered(memberKey(target.prototype, method)),
    );
    if (registered !== undefined) {
      throw new Error(
        `@controller('${prefix}') on ${target.name}: the route of ${registered} is registered already, because the ` +
          `class was loaded after initializeApplication() of its appId. Import the controller before that call`,
      );
    }
    configs.set(target, { ...options, prefix });
  };
}

/**
 * The @controller of a class, with what it leaves out taken from the classes it extends: a subclass
 * with a path of its own keeps the authentication of its parent.
 */
export function controllerConfig(target: object): Partial<ControllerConfig> {
  let config: Partial<ControllerConfig> = {};
  for (let ctor: any = target; typeof ctor === 'function'; ctor = Object.getPrototypeOf(ctor)) {
    config = { ...configs.get(ctor), ...config };
  }
  return config;
}

export function joinPath(prefix: string | undefined, path: string): string {
  return prefix === undefined ? path : clearRoutePath(`${prefix}/${path}`) || '/';
}
