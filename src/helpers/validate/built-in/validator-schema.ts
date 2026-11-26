/**
 * A validator from build() / buildSync() carries the OpenAPI schema its rules describe under this
 * key, so a request field is documented from its validator without repeating the rules in
 * @documentProperty. Rules that cannot be described (custom(), when(), match(), trim()) add nothing.
 */
export const validatorSchema: unique symbol = Symbol.for('alado.validatorSchema');

export type ValidatorSchema = Record<string, any>;

/** A copy of the schema `fn` was built with, or undefined for a function that is not a built validator. */
export function schemaOfValidator(fn: unknown): ValidatorSchema | undefined {
  const schema: ValidatorSchema | undefined =
    typeof fn === 'function' ? ((fn as any)[validatorSchema] as ValidatorSchema | undefined) : undefined;
  return schema ? structuredClone(schema) : undefined;
}
