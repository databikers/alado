import { CompiledHooks } from '@dto';

export const hookNames: readonly (keyof CompiledHooks)[] = [
  'onRequest',
  'beforeHandler',
  'beforeSend',
  'onFinished',
];
export const routeHookNames: readonly (keyof CompiledHooks)[] = [
  'beforeHandler',
  'beforeSend',
  'onFinished',
];

/**
 * Checks hooks when the server or a route is defined and returns them as lists, or undefined when
 * there are none, so a request only looks at one value to know that it has no hooks. A name that
 * is not a hook is refused: a typo (`onFinish`) would otherwise be a hook that never runs.
 */
export function compileHooks(
  hooks: unknown,
  where: string,
  allowed: readonly (keyof CompiledHooks)[] = hookNames,
): CompiledHooks | undefined {
  if (hooks === undefined) {
    return undefined;
  }
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) {
    throw new Error(`${where} should be an object of hooks: ${allowed.join(', ')}`);
  }
  const compiled: CompiledHooks = {};
  let any: boolean = false;
  for (const name of Object.keys(hooks)) {
    if (!allowed.includes(name as keyof CompiledHooks)) {
      throw new Error(
        name === 'onRequest'
          ? `${where}.onRequest is not a hook of a route: it runs before a route is known. Set it in the server options`
          : `${where}.${name} is not a hook: use ${allowed.join(', ')}`,
      );
    }
    const value: unknown = (hooks as Record<string, unknown>)[name];
    if (value === undefined) {
      continue;
    }
    const list: unknown[] = Array.isArray(value) ? value : [value];
    list.forEach((hook: unknown, i: number) => {
      if (typeof hook !== 'function') {
        throw new Error(`${where}.${name}${Array.isArray(value) ? `[${i}]` : ''} should be a function`);
      }
    });
    if (list.length) {
      (compiled as Record<string, unknown[]>)[name] = [...list];
      any = true;
    }
  }
  return any ? compiled : undefined;
}
