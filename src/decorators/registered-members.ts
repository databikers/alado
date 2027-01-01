import { AladoConfigurationError } from '@dto';

// Members whose route was registered the moment its HTTP decorator ran (the application already
// existed). Decorators apply bottom-up, so one written above @get/@post/... runs after that and
// its configuration would never reach the route.
const registeredMembers: Set<string> = new Set<string>();

export function markRegistered(key: string): void {
  registeredMembers.add(key);
}

export function isRegistered(key: string): boolean {
  return registeredMembers.has(key);
}

export function assertNotRegistered(key: string, decorator: string): void {
  if (registeredMembers.has(key)) {
    throw new Error(
      `@${decorator} on ${key} is applied after its route was registered, so it would be ignored. ` +
        `Place the HTTP method decorator (@get, @post, ...) above every other decorator of the method.`,
    );
  }
}

// "<decorator> <member>" for every method decorator already applied: a second one of the same kind
// on the same method would replace the first one's configuration without a word (two @withAuth or
// two @accessControl would silently drop the checks of one of them)
const declaredMembers: Set<string> = new Set<string>();

const howToCombine: Record<string, string> = {
  withAuth: 'pass every strategy to one @withAuth: @withAuth(a, b) for any of them, @withAuth(allOf(a, b)) for all',
  accessControl:
    'list every rule in one @accessControl: @accessControl([a, b]) for all of them, @accessControl(a, b) for any',
  defineRequest: 'declare every request part in one @defineRequest({ headers, path, query, body, files })',
  defineResponse: 'a method has one response definition',
  rateLimit: 'a route has one limit',
  hooks: 'pass every hook to one @hooks({ beforeHandler, beforeSend, onFinished }), a list for several of one kind',
};

export function assertDeclaredOnce(key: string, decorator: string): void {
  const entry: string = `${decorator} ${key}`;
  if (declaredMembers.has(entry)) {
    throw new AladoConfigurationError(
      'DECORATOR_REPEATED',
      `@${decorator} is applied more than once on ${key}, so one would replace the other: ` +
        `${howToCombine[decorator] || 'apply it once'}.`,
    );
  }
  declaredMembers.add(entry);
}
