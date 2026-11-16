import { initializeInjector } from './initialize-injector';
import { fieldDefinition, propertyDefinitions } from './property-definitions';

export function transformProperty(propertyTransformer: (value: any) => any | Promise<any>) {
  initializeInjector();
  return function (...args: any[]) {
    const definitions = propertyDefinitions(args[0], args[1] as string, 'transformProperty');
    fieldDefinition(definitions, args[1] as string).transform = propertyTransformer;
  };
}
