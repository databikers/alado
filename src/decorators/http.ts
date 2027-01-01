import { DEFAULT_ID, HttpMethod } from '@const';
import { injector } from '@injector';
import { AladoServer } from '@alado';
import { ContextAuth } from '@dto';
import { ContextOptions, HttpDecoratorOptions } from '@options';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { ControllerInstances, controllerInstances } from './controller-instances';
import { ControllerConfig, controllerConfig, joinPath } from './controller';
import { markRegistered } from './registered-members';

/** A route declared before its application exists, with what tells whether a subclass declares it again. */
export type PendingRoute = ((app: AladoServer) => void) & {
  target: object;
  member: string;
  httpMethod: HttpMethod;
  path: string;
};

// prototypes of the classes that declare a route
export const routedPrototypes: WeakSet<object> = new WeakSet<object>();

const optionNames: readonly string[] = [
  'appId',
  'title',
  'description',
  'isHidden',
  'disable',
  'tags',
  'rawBody',
  'maxBodySizeBytes',
];

// checked where the decorator is written: `disabled: true`, or disable: 'true' from an environment
// variable, left a route on that was meant to be off, and nothing said so
function checkOptions(route: string, options: HttpDecoratorOptions): void {
  for (const name of Object.keys(options)) {
    if (!optionNames.includes(name)) {
      throw new Error(`Route ${route}: "${name}" is not an option of the decorator: use ${optionNames.join(', ')}`);
    }
  }
  if (options.disable !== undefined && typeof options.disable !== 'boolean') {
    throw new Error(`Route ${route}: the option disable should be a boolean, got ${JSON.stringify(options.disable)}`);
  }
}

function callHttpMethod(httpMethod: HttpMethod, path: string, options: HttpDecoratorOptions = {}) {
  checkOptions(`${httpMethod} ${path}`, options);
  initializeInjector();
  const normalizedMethod: string = httpMethod.toLowerCase();
  const appId: string = options?.appId || DEFAULT_ID;
  const app: AladoServer = injector.injected.appMapping[appId];
  return function (instance: any, method: string) {
    routedPrototypes.add(instance);
    const key: string = memberKey(instance, method);
    if (options.disable === true) {
      // the decorators below this one have run already and stay unused; the ones above it are
      // still checked as for a registered route
      if (app) {
        markRegistered(key);
      }
      return;
    }
    const fn = (app: AladoServer): void => {
      const instances: ControllerInstances = controllerInstances(app);
      // the class that answers the route, which may extend the one that declares it: its @controller counts
      const owner: object =
        (instances.byPrototype.get(instance) as object | undefined)?.constructor ?? instance.constructor;
      const shared: Partial<ControllerConfig> = controllerConfig(owner);
      const fullPath: string = joinPath(shared.prefix, path);
      const defaultDescription: string = `${httpMethod} ${fullPath}`;
      // false: @withAuth(false), a route left open in a controller with auth
      const auth: ContextAuth | false | undefined = injector.injected.authMapping[key] ?? shared.auth;
      app[normalizedMethod as 'post' | 'query' | 'get' | 'put' | 'patch' | 'delete' | 'head'](
        fullPath,
        {
          title: options.title || defaultDescription,
          auth: auth || undefined,
          accessControl: injector.injected.accessControlMapping[key] || undefined,
          hooks: injector.injected.hooksMapping[key] || undefined,
          // ?? and not ||: false (no limit for this route) is a value
          rateLimit: injector.injected.rateLimitMapping[key] ?? undefined,
          options: {
            allowUnknownFields: false,
            rawBody: options.rawBody || false,
            maxBodySizeBytes: options.maxBodySizeBytes,
            isHidden: options.isHidden || false,
            openApiDoc: {
              description: options.description || defaultDescription,
              operationId: defaultDescription,
              tags: [
                ...new Set([
                  ...(shared.tags ?? []),
                  ...(options.tags ?? []),
                ]),
              ],
            },
          } as ContextOptions,
          request: injector.injected.requestMapping[key] || {},
          response: injector.injected.responseMapping[key],
        },
        // `instance` is the prototype; call on the constructed controller so
        // properties set in its constructor (injected services, options) exist, and the method of
        // that controller: a class that extends this one may override it
        (request: any) => {
          const controller: any = instances.byPrototype.get(instance) ?? instance;
          return controller[method](request);
        },
      );
    };
    if (app) {
      markRegistered(key);
      // routes still waiting were declared before this one: register them first, in their order
      const shadowApp = injector.injected.shadowAppMapping[appId];
      if (Array.isArray(shadowApp) && shadowApp.length) {
        while (shadowApp.length) {
          const pending = shadowApp.shift();
          pending(app);
        }
      }
      fn(app);
    } else {
      injector.injected.shadowAppMapping[appId] = injector.injected.shadowAppMapping[appId] || [];
      const pending: PendingRoute = Object.assign(fn, { target: instance, member: method, httpMethod, path });
      injector.injected.shadowAppMapping[appId].push(pending);
    }
  };
}

export function get(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.GET, path, options);
}

export function query(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.QUERY, path, options);
}

export function post(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.POST, path, options);
}

export function put(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.PUT, path, options);
}

export function patch(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.PATCH, path, options);
}

export function del(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.DELETE, path, options);
}

export function head(path: string, options: HttpDecoratorOptions = {}) {
  return callHttpMethod(HttpMethod.HEAD, path, options);
}
