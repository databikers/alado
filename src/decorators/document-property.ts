import { PropertyDocumentation } from '@dto';
import { initializeInjector } from './initialize-injector';
import { fieldDefinition, propertyDefinitions } from './property-definitions';

export function documentProperty(propertyDocumentation: PropertyDocumentation) {
  initializeInjector();
  return function (...args: any[]) {
    const definitions = propertyDefinitions(args[0], args[1] as string, 'documentProperty');
    fieldDefinition(definitions, args[1] as string).openApiDoc = propertyDocumentation;
  };
}
