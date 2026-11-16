import { AccessControlConfig, ContextAccessControl } from '@dto';

const cache: WeakMap<object, AccessControlConfig<any>[][]> = new WeakMap<object, AccessControlConfig<any>[][]>();

/**
 * Context.accessControl as a list of alternatives, each a list of rules that must all pass: a list of
 * rules is one alternative ([a, b] is [[a, b]], [] is none), `{ anyOf: [a, [b, c]] }` is [[a], [b, c]].
 * Built once per access-control config.
 */
export function accessControlAlternatives(
  accessControl: ContextAccessControl | undefined,
): AccessControlConfig<any>[][] {
  if (!accessControl) {
    return [];
  }
  let alternatives: AccessControlConfig<any>[][] | undefined = cache.get(accessControl);
  if (!alternatives) {
    alternatives = Array.isArray(accessControl)
      ? accessControl.length
        ? [accessControl]
        : []
      : accessControl.anyOf.map((alternative) => (Array.isArray(alternative) ? alternative : [alternative]));
    cache.set(accessControl, alternatives);
  }
  return alternatives;
}

// every rule of Context.accessControl, in the order declared
export function accessControlRules(accessControl: ContextAccessControl | undefined): AccessControlConfig<any>[] {
  return accessControlAlternatives(accessControl).flat();
}

// the same shape with every rule replaced by map(rule)
export function mapAccessControl(
  accessControl: ContextAccessControl,
  map: (rule: AccessControlConfig<any>) => AccessControlConfig<any>,
): ContextAccessControl {
  return Array.isArray(accessControl)
    ? accessControl.map(map)
    : {
        anyOf: accessControl.anyOf.map((alternative) =>
          Array.isArray(alternative) ? alternative.map(map) : map(alternative),
        ),
      };
}
