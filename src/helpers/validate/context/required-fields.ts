import { Context, PropertyDefinition } from '@dto';
import { isRequiredValidator } from '../built-in/required-input';

// the request parts declared field by field (files carry their own `required`)
const fieldParts: string[] = [
  'headers',
  'query',
  'path',
  'body',
  'auth',
];

/**
 * A field whose validator was built with .required() is required, also when its definition leaves
 * `validation.required` out. A validator runs on a value that is present only, so a request without
 * the field used to pass: `validate.string().email().required().build()` never ran, and the OpenAPI
 * document listed the field as optional. Done once when the route is registered, before the OpenAPI
 * document is built. The definitions are copied, not changed: one DTO is often shared by routes.
 */
export function normalizeRequiredFields(context: Context<any>): void {
  const request: Record<string, any> | undefined = context.request as Record<string, any> | undefined;
  if (!request) {
    return;
  }
  for (const part of fieldParts) {
    const fields: Record<string, PropertyDefinition> | undefined = request[part];
    if (!fields || typeof fields !== 'object') {
      continue;
    }
    let copy: Record<string, PropertyDefinition> | undefined;
    for (const name in fields) {
      const definition: PropertyDefinition = fields[name];
      if (definition?.validation?.required !== true && isRequiredValidator(definition?.validation?.handler)) {
        copy ||= { ...fields };
        copy[name] = { ...definition, validation: { ...definition.validation, required: true } };
      }
    }
    if (copy) {
      request[part] = copy;
    }
  }
}
