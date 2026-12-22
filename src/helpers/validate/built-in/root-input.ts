/**
 * Carried by a validator with a when() or match() rule: it is called with the object its value belongs
 * to as the second argument. Other handlers are called with the value alone, as always: a function
 * such as validator's isEmail(value, options) would take the object for its options.
 */
export const rootInput: unique symbol = Symbol.for('alado.rootInput');

export function readsRoot(handler: unknown): boolean {
  return typeof handler === 'function' && (handler as any)[rootInput] === true;
}
