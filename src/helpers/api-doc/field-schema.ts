import { schemaOfValidator } from '../validate/built-in/validator-schema';

/**
 * The schema of a declared field: the one its validator describes, with the keys given in
 * @documentProperty on top, or `{}` (any value) when neither says anything. OpenAPI requires a
 * schema on every parameter.
 */
export function fieldSchema(definition: any): any {
  return {
    ...(schemaOfValidator(definition?.validation?.handler) || {}),
    ...(definition?.openApiDoc?.schema || {}),
  };
}

// a body property: its schema with the documented description and example, which have no other place
export function propertySchema(definition: any): any {
  const schema: any = fieldSchema(definition);
  const doc: any = definition?.openApiDoc;
  if (doc?.description !== undefined) {
    schema.description = doc.description;
  }
  if (doc?.example !== undefined) {
    schema.example = doc.example;
  }
  return schema;
}
