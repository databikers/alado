import { AladoServerError, FieldError } from '@dto';

/** The fields a request is refused for, gathered with validationErrors: 'all'. */
export class RefusedFields {
  private first?: AladoServerError;
  private readonly errors: FieldError[] = [];

  public add(field: string, error: AladoServerError): void {
    this.first ??= error;
    this.errors.push({ field, message: error.message });
  }

  /** The answer: the status and message of the first field, as without the option, and the list of all. */
  public toError(): AladoServerError | undefined {
    return this.first && { statusCode: this.first.statusCode, message: this.first.message, errors: this.errors };
  }
}
