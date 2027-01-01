import { AladoServerError, PropertyValidation } from '@dto';
import { initializeInjector } from './initialize-injector';
import { fieldDefinition, propertyDefinitions } from './property-definitions';

type ValidationHandler = PropertyValidation['handler'];

// PropertyValidation with an error of alado's own when none is given
type FieldValidation = Omit<PropertyValidation, 'error'> & { error?: AladoServerError };

/**
 * The validator of a field: `@validateProperty(validate.string().email().required().build())`, or
 * `{ handler, error, required }` for an error of your own. Without one a refused field is answered with
 * 400 and `Invalid <field>`.
 */
export function validateProperty(validation: ValidationHandler | FieldValidation) {
  initializeInjector();
  const given: FieldValidation =
    typeof validation === 'function' ? { handler: validation as ValidationHandler } : validation;
  return function (...args: any[]) {
    const field: string = args[1] as string;
    for (const value of [
      given,
      given?.handler,
    ]) {
      // validate.string() without build() is a builder: no request could be checked with it
      if (typeof (value as any)?.build === 'function') {
        throw new Error(
          `@validateProperty of ${args[0].constructor.name}.${field} got a validator that is not built: ` +
            `end it with .build() or .buildSync()`,
        );
      }
    }
    const definitions = propertyDefinitions(args[0], field, 'validateProperty');
    fieldDefinition(definitions, field).validation =
      given && given.error === undefined
        ? { ...given, error: { statusCode: 400, message: `Invalid ${field}` } }
        : (given as PropertyValidation);
  };
}
