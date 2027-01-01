import { AladoServer } from '@alado';
import {
  ContextAccessControl,
  ContextAuth,
  FilePropertyDefinition,
  PropertyDefinition,
  RouteHooks,
  RouteRateLimit,
  ContextRequest,
} from '@dto';

export type InjectorOptions = {
  appMapping: Record<string, AladoServer>;
  shadowAppMapping: Record<string, any>;
  // false: @withAuth(false), no authentication whatever the @controller says
  authMapping: Record<string, ContextAuth | false>;
  accessControlMapping: Record<string, ContextAccessControl>;
  hooksMapping: Record<string, RouteHooks>;
  rateLimitMapping: Record<string, RouteRateLimit>;
  requestMapping: Record<string, ContextRequest>;
  responseMapping: Record<string, any>;
  controllers: Record<string, Object>;
  propertyDefinitionsMapping: Record<string, Record<string, PropertyDefinition | FilePropertyDefinition>>;
};
