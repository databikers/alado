import { AladoServerError } from './alado-server-error';

export type AccessControlConfig<T> = {
  inputProperty: string;
  transformInputProperty?: (inputPropertyValue: unknown) => T | Promise<T>;
  compareWithProperty?: string;
  expectedValue?: T;
  accessControlHandler?: (inputPropertyValue: unknown) => boolean | Promise<boolean>;
} & AladoServerError;

/**
 * One way to be allowed: a rule alone, or a group of rules that must all pass.
 */
export type AccessControlAlternative = AccessControlConfig<any> | AccessControlConfig<any>[];

/**
 * Context.accessControl: a list of rules that must all pass, or `{ anyOf }`, a list of alternatives
 * of which any one is enough (each a rule or a group of rules that must all pass):
 * `[admin, owner]` needs both, `{ anyOf: [admin, owner] }` either, `{ anyOf: [[member, owner], admin] }`
 * a member who owns the resource, or an admin.
 */
export type ContextAccessControl = AccessControlConfig<any>[] | { anyOf: AccessControlAlternative[] };
