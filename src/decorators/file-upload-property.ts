import { FilePropertyDefinition } from '@dto';
import { initializeInjector } from './initialize-injector';
import { propertyDefinitions } from './property-definitions';

export function fileUploadProperty(filePropertyDefinition: FilePropertyDefinition) {
  initializeInjector();
  return function (...args: any[]) {
    propertyDefinitions(args[0], args[1] as string, 'fileUploadProperty')[args[1] as string] = filePropertyDefinition;
  };
}
