import { PropertyValidation } from '@dto';
import { initializeInjector } from './initialize-injector';
import { fieldDefinition, propertyDefinitions } from './property-definitions';

export function validateProperty(propertyValidation: PropertyValidation) {
  initializeInjector();
  return function (...args: any[]) {
    const definitions = propertyDefinitions(args[0], args[1] as string, 'validateProperty');
    fieldDefinition(definitions, args[1] as string).validation = propertyValidation;
  };
}
