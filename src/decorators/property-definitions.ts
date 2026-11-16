import { AladoConfigurationError, FilePropertyDefinition, PropertyDefinition } from '@dto';
import { injector } from '@injector';
import { classKey } from './class-key';

type Definitions = Record<string, PropertyDefinition | FilePropertyDefinition>;

// "<class>.<property>" -> the property decorators already applied to it
const appliedDecorators: Map<string, Set<string>> = new Map<string, Set<string>>();

/**
 * Records `decorator` on a DTO property and returns the definitions of its class. A decorator applied
 * twice to one property would replace the first one's setting (two @validateProperty keep only one
 * validator, so the other check is silently gone), and @fileUploadProperty describes a file while
 * the others describe a field: mixed, one replaces the other's definition depending on the order.
 * Both throw. A subclass that decorates an inherited property again has its own entry.
 */
export function propertyDefinitions(target: { constructor: object }, property: string, decorator: string): Definitions {
  const key: string = `${classKey(target.constructor)}.${property}`;
  let applied: Set<string> | undefined = appliedDecorators.get(key);
  if (!applied) {
    applied = new Set<string>();
    appliedDecorators.set(key, applied);
  }
  if (applied.has(decorator)) {
    throw new AladoConfigurationError(
      'DECORATOR_REPEATED',
      `@${decorator} is applied more than once on ${key}, so one would replace the other: apply it once`,
    );
  }
  const isFile: boolean = decorator === 'fileUploadProperty';
  for (const other of applied) {
    if ((other === 'fileUploadProperty') !== isFile) {
      throw new AladoConfigurationError(
        'DECORATOR_REPEATED',
        `@${decorator} and @${other} are both applied on ${key}: @fileUploadProperty defines a file on its own, ` +
          `@validateProperty, @transformProperty and @documentProperty define a field`,
      );
    }
  }
  applied.add(decorator);
  const mapping: Record<string, Definitions> = (injector.injected.propertyDefinitionsMapping ||= {});
  return (mapping[classKey(target.constructor)] ||= {});
}

// the field definition of a property, created on first use
export function fieldDefinition(definitions: Definitions, property: string): PropertyDefinition {
  return (definitions[property] ||= {} as PropertyDefinition) as PropertyDefinition;
}
