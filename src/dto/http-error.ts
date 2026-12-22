/**
 * An error meant for the client: thrown from a handler (or anything it calls), it is answered with
 * its status and message. Other Error objects are answered with a generic 500, whatever properties
 * they carry: an error from a library or an SDK often has a `statusCode` and a message describing
 * internals (hosts, resource names), which must not reach the client.
 */
import { STATUS_CODES } from 'http';

// the same symbol in every copy of alado in the process
const httpErrorBrand: unique symbol = Symbol.for('alado.HttpError') as any;

/**
 * Whether a thrown value is an HttpError, also one of another copy of alado: a package with its own
 * dependency on it (another version, a linked workspace) has another class, which instanceof refuses.
 */
export function isHttpError(e: any): boolean {
  return e instanceof HttpError || (e instanceof Error && (e as any)[httpErrorBrand] === true);
}

export class HttpError extends Error {
  public readonly statusCode: number;

  /** `message` left out or empty: the reason phrase of the status ("Not Found" for 404). */
  constructor(statusCode: number, message?: string) {
    // checked here: an HttpError with another status was answered with a generic 500 when thrown,
    // far from the line that built it (new HttpError(302, ...), new HttpError('404', ...))
    if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
      throw new RangeError(`HttpError statusCode should be a whole number from 400 to 599, got ${String(statusCode)}`);
    }
    super(message || STATUS_CODES[statusCode] || 'Error');
    this.name = 'HttpError';
    this.statusCode = statusCode;
  }
}

// on the prototype, not a field: an HttpError that is logged or serialised looks as before
Object.defineProperty(HttpError.prototype, httpErrorBrand, { value: true });
