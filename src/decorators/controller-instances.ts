import type { AladoServer } from '@alado';

/**
 * The controller instances of one application. Method decorators run on the prototype before any
 * instance exists, so handlers look the instance up by that prototype when a request arrives.
 */
export type ControllerInstances = {
  // controller prototype -> the instance created by initializeApplication
  byPrototype: WeakMap<object, unknown>;
  // prototypes of the classes listed as controllers: their instance is their own, not one of a subclass
  own: WeakSet<object>;
};

const instances: WeakMap<AladoServer, ControllerInstances> = new WeakMap<AladoServer, ControllerInstances>();

// per application: one controller class can serve two of them, each with an instance of its own
export function controllerInstances(app: AladoServer): ControllerInstances {
  let known: ControllerInstances | undefined = instances.get(app);
  if (known === undefined) {
    known = { byPrototype: new WeakMap(), own: new WeakSet() };
    instances.set(app, known);
  }
  return known;
}
