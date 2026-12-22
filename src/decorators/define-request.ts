import { FilePropertyDefinition, PropertyDefinition, Request } from '@dto';
import { injector } from '@injector';
import { AnyClass } from '@options';
import { initializeInjector } from './initialize-injector';
import { classKey, memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

/**
 * The decorated properties of a DTO class and of the classes it extends. Each class keeps its own
 * entry (keyed by the class the decorator ran on), so a DTO that extends another would otherwise
 * lose the parent's fields: not validated, not required, and stripped as unknown. A property
 * decorated again in a subclass replaces the parent's definition.
 */
function inheritedDefinitions(dto: AnyClass): Record<string, PropertyDefinition | FilePropertyDefinition> | undefined {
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

export function defineRequest(request: Partial<Record<keyof Request, AnyClass>>) {
  initializeInjector();
  for (const part in request) {
    const dto: AnyClass | undefined = request[part as keyof Request];
    // an import cycle gives undefined; a class whose fields have no decorators declares nothing: both
    // left the handler with an empty object for that part, without a word
    if (typeof dto !== 'function') {
      throw new Error(`@defineRequest: ${part} should be a DTO class, got ${String(dto)} (an import cycle?)`);
    }
    if (!inheritedDefinitions(dto)) {
      throw new Error(
        `@defineRequest: ${dto.name || 'the class'} of ${part} has no field with @validateProperty or ` +
          `@fileUploadProperty, so the handler would always get {} there`,
      );
    }
  }
  return function (...args: any[]) {
    if (!injector.injected.requestMapping) {
      injector.injected.requestMapping = {};
    }
    const key: string = memberKey(args[0], args[1]);
    assertNotRegistered(key, 'defineRequest');
    assertDeclaredOnce(key, 'defineRequest');
    const r: Record<string, Record<string, PropertyDefinition | FilePropertyDefinition>> = {};
    for (const k in request) {
      const dto = request[k as keyof Request];
      r[k] = dto ? inheritedDefinitions(dto) : (undefined as any);
      injector.injected.requestMapping[key] = r;
    }
  };
}
