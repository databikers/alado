import { FilePropertyDefinition, PropertyDefinition, Request } from '@dto';
import { injector } from '@injector';
import { AnyClass } from '@options';
import { inheritedDefinitions } from '@helper';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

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
