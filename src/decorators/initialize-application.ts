import { isDeepStrictEqual } from 'util';

import { AladoServerOptions, AnyClass, ControllerFactory, InitializeApplicationOptions } from '@options';
import { injector } from '@injector';
import { DEFAULT_ID } from '@const';
import { AladoServer } from '@alado';
import { initializeInjector } from './initialize-injector';
import { PendingRoute, routedPrototypes } from './http';
import { ControllerInstances, controllerInstances } from './controller-instances';
import { clearRoutePath, distinguishControllerBuildStrategy, safeLog } from '@helper';

// appId -> the serverOptions its server was created with, and a copy taken before the server read them
const createdWith: Map<string, { given: AladoServerOptions; copy: AladoServerOptions }> = new Map();

function copyOptions(options: AladoServerOptions): AladoServerOptions {
  return {
    ...options,
    ...(options.cors ? { cors: { ...options.cors } } : {}),
    ...(options.openApiDoc ? { openApiDoc: { ...options.openApiDoc } } : {}),
  };
}

/**
 * A server is created once per appId; a later call adds its controllers to it. Other serverOptions
 * in that call (another port, logger or CORS setting) were dropped without a word: they are
 * reported, so a second application meant to run on its own is noticed (give it its own appId).
 */
function reportIgnoredOptions(appId: string, serverOptions: AladoServerOptions): void {
  const first = createdWith.get(appId);
  if (!first || serverOptions === first.given || isDeepStrictEqual(copyOptions(serverOptions), first.copy)) {
    return;
  }
  safeLog(
    serverOptions.logger ?? first.given.logger ?? (console as any),
    'log',
    `alado: initializeApplication was called again for appId "${appId}" with other serverOptions; the server ` +
      `of that appId exists already, so they are ignored and its controllers are added to it. Give another ` +
      `application its own appId (in its HTTP decorators too).`,
  );
}

/**
 * A method overridden in a subclass and decorated again declares the same route twice, once in each
 * class. The class listed as a controller decides: its declaration (or the nearest one it inherits)
 * is registered and the other left out. When both classes are listed, both stay, and the second one
 * is refused as ROUTE_ALREADY_REGISTERED.
 */
function replacedRoutes(routes: PendingRoute[], listed: WeakSet<object>): Set<PendingRoute> {
  const replaced: Set<PendingRoute> = new Set<PendingRoute>();
  // only a class with an ancestor among the declaring ones can declare a route again
  const byRoute: Map<string, PendingRoute[]> = new Map<string, PendingRoute[]>();
  for (const route of routes) {
    const key: string = `${route.httpMethod} ${clearRoutePath(route.path)} ${route.member}`;
    byRoute.set(key, [
      ...(byRoute.get(key) ?? []),
      route,
    ]);
  }
  for (const same of byRoute.values()) {
    for (const base of same) {
      for (const derived of same) {
        if (!Object.prototype.isPrototypeOf.call(base.target, derived.target)) {
          continue;
        }
        if (!listed.has(base.target)) {
          replaced.add(base);
        } else if (!listed.has(derived.target)) {
          replaced.add(derived);
        }
      }
    }
  }
  return replaced;
}

export function initializeApplication(initializeApplicationOptions: InitializeApplicationOptions): AladoServer {
  initializeInjector();
  const { serverOptions, controllers } = initializeApplicationOptions;
  const appId: string = serverOptions.appId || DEFAULT_ID;
  if (injector.injected.appMapping[appId]) {
    reportIgnoredOptions(appId, serverOptions);
  } else {
    const copy: AladoServerOptions = copyOptions(serverOptions);
    injector.injected.appMapping[appId] = new AladoServer(serverOptions);
    createdWith.set(appId, { given: serverOptions, copy });
  }
  const app: AladoServer = injector.injected.appMapping[appId];
  const instances: ControllerInstances = controllerInstances(app);
  for (const data of controllers) {
    const strategy = distinguishControllerBuildStrategy(data);
    let controller: AnyClass;
    let options: any[] = [];
    switch (strategy) {
      case 'simple':
        controller = data as AnyClass;
        break;
      case 'complex':
        controller = (data as ControllerFactory<AnyClass, any>).controller;
        options = (data as ControllerFactory<AnyClass, any>).options;
        break;
    }
    if (controller) {
      const instance: unknown = new controller(...options);
      instances.byPrototype.set(controller.prototype, instance);
      // a route declared in a class this controller extends is registered on that class: its handler
      // looks the instance up by that prototype and found none, so the method ran with `this` set to
      // the prototype, without anything the constructor had set. The classes it extends answer with
      // this instance too, unless they are (or were) listed as controllers themselves
      for (
        let parent: object | null = Object.getPrototypeOf(controller.prototype);
        parent !== null && parent !== Object.prototype;
        parent = Object.getPrototypeOf(parent)
      ) {
        if (!instances.own.has(parent)) {
          const other: any = instances.byPrototype.get(parent);
          if (other && other.constructor !== controller && routedPrototypes.has(parent)) {
            // the routes of the base are registered once, so only one of the two can answer them
            safeLog(
              serverOptions.logger ?? (console as any),
              'log',
              `alado: ${other.constructor.name} and ${controller.name} both extend ${parent.constructor.name}, whose ` +
                `routes are registered once: ${controller.name} answers them. Declare the routes in each controller, ` +
                `or list ${parent.constructor.name} itself.`,
            );
          }
          instances.byPrototype.set(parent, instance);
        }
      }
      instances.own.add(controller.prototype);
    }
  }
  const shadowApp = injector.injected.shadowAppMapping[appId];
  if (Array.isArray(shadowApp)) {
    const replaced: Set<PendingRoute> = replacedRoutes(shadowApp, instances.own);
    shadowApp.splice(0, shadowApp.length, ...shadowApp.filter((route: PendingRoute) => !replaced.has(route)));
  }
  if (Array.isArray(shadowApp) && shadowApp.length) {
    // in declaration order: it decides the order of the OpenAPI document and of conflict errors
    while (shadowApp.length) {
      const fn = shadowApp.shift();
      fn(app);
    }
  }
  return app;
}
