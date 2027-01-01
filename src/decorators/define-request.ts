import { ContextRequest, FilePropertyDefinition, PropertyDefinition, ReadsDeclared, Request } from '@dto';
import { injector } from '@injector';
import { AnyClass } from '@options';
import { inheritedDefinitions, isWholeBody } from '@helper';
import { initializeInjector } from './initialize-injector';
import { memberKey } from './class-key';
import { assertDeclaredOnce, assertNotRegistered } from './registered-members';

type RequestParts = Partial<Record<keyof Request, AnyClass>>;

/**
 * Applied to a handler whose request is a TypedRequest, it does not compile when the handler reads a part
 * that is not declared here, or reads it with another type.
 */
type RequestDecorator<Parts> = <Handler extends (...args: any[]) => any>(
  target: object,
  method: string | symbol,
  descriptor?: TypedPropertyDescriptor<Handler> & ReadsDeclared<Handler, Parts>,
) => void;

/**
 * The request of a route: a DTO class per part. `body: String` and `body: Buffer` give the handler the
 * whole body instead of fields: its text, whatever text type it has, or its bytes, whatever type it has.
 */
export function defineRequest<Parts extends RequestParts>(request: Parts): RequestDecorator<Parts> {
  initializeInjector();
  for (const part in request) {
    const dto: AnyClass | undefined = request[part as keyof Request];
    if (part === 'body' && isWholeBody(dto)) {
      continue;
    }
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
    const r: Record<string, Record<string, PropertyDefinition | FilePropertyDefinition> | AnyClass> = {};
    for (const k in request) {
      const dto = request[k as keyof Request];
      r[k] = k === 'body' && isWholeBody(dto) ? dto : dto ? inheritedDefinitions(dto) : (undefined as any);
      injector.injected.requestMapping[key] = r as ContextRequest;
    }
  };
}
