/**
 * A validator built after .required() carries this marker. A validator runs on a value that is
 * present only, so the request validation reads the marker to refuse a request without the field
 * (see required-fields.ts), and the OpenAPI document lists the field as required.
 */
export const requiredInput: unique symbol = Symbol.for('alado.requiredInput');

/** Whether `fn` is a validator built with .required(). */
export function isRequiredValidator(fn: unknown): boolean {
  return typeof fn === 'function' && (fn as any)[requiredInput] === true;
}
