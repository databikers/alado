import { AladoServer } from '@alado';
import { ContextAccessControl, ContextAuth, FilePropertyDefinition, PropertyDefinition, RouteHooks } from '@dto';

export type InjectorOptions = {
  appMapping: Record<string, AladoServer>;
  shadowAppMapping: Record<string, any>;
  authMapping: Record<string, ContextAuth>;
  accessControlMapping: Record<string, ContextAccessControl>;
  hooksMapping: Record<string, RouteHooks>;
  requestMapping: Record<string, Record<string, Record<string, PropertyDefinition | FilePropertyDefinition>>>;
  responseMapping: Record<string, any>;
  controllers: Record<string, Object>;
  propertyDefinitionsMapping: Record<string, Record<string, PropertyDefinition | FilePropertyDefinition>>;
};
