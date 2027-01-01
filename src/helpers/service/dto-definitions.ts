import { FilePropertyDefinition, PropertyDefinition } from '@dto';
import { injector } from '@injector';
import { AnyClass } from '@options';
import { classKey } from '../../decorators/class-key';

/**
 * The decorated properties of a DTO class and of the classes it extends. Each class keeps its own
 * entry (keyed by the class the decorator ran on), so a DTO that extends another would otherwise
 * lose the parent's fields: not validated, not required, and stripped as unknown. A property
 * decorated again in a subclass replaces the parent's definition.
 */
export function inheritedDefinitions(
  dto: AnyClass,
): Record<string, PropertyDefinition | FilePropertyDefinition> | undefined {
  const chain: object[] = [];
  for (
    let ctor: any = dto;
    typeof ctor === 'function' && ctor !== Function.prototype;
    ctor = Object.getPrototypeOf(ctor)
  ) {
    chain.unshift(ctor);
  }
  let merged: Record<string, PropertyDefinition | FilePropertyDefinition> | undefined;
  for (const ctor of chain) {
    const own = injector.injected.propertyDefinitionsMapping?.[classKey(ctor)];
    if (own) {
      merged = { ...merged, ...own };
    }
  }
  return merged;
}
