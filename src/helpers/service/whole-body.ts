import { AladoConfigurationError, Context } from '@dto';
import { authStrategies } from './auth-alternatives';
import { accessControlRules } from './access-control-alternatives';

/** A body given to the handler whole, not as fields: `body: String` is 'text', `body: Buffer` is 'bytes'. */
export type WholeBody = 'text' | 'bytes';

const wholeBodies: WeakMap<Context<any>, WholeBody> = new WeakMap();

export function wholeBody(context: Context<any>): WholeBody | undefined {
  return wholeBodies.get(context);
}

export function isWholeBody(body: unknown): body is StringConstructor | BufferConstructor {
  return body === String || body === Buffer;
}

/**
 * Takes `body: String` or `body: Buffer` out of a context being registered: from then on the route has no
 * body fields, and wholeBody() tells how its body is read. Kept per context, which several routes may share.
 */
export function takeWholeBody(context: Context<any>, route: string): void {
  const body: unknown = context?.request?.body;
  if (!isWholeBody(body)) {
    return;
  }
  const name: string = body === String ? 'String' : 'Buffer';
  if (Object.keys(context.request?.files || {}).length) {
    throw new AladoConfigurationError(
      'WHOLE_BODY',
      `Route ${route} declares files and body: ${name}: a body is taken whole or split into fields and files, not both`,
    );
  }
  wholeBodies.set(context, body === String ? 'text' : 'bytes');
  context.request = { ...context.request, body: {} };
}

/** A check that reads a field of a body without fields would refuse every request: told at startup. */
export function assertWholeBodyReaders(context: Context<any>, route: string): void {
  const whole: WholeBody | undefined = wholeBodies.get(context);
  if (!whole) {
    return;
  }
  const unset: RegExp = whole === 'text' ? /^(body[.[]|files)/ : /^(body[.[]|files|rawBody$)/;
  const paths: unknown[] = [
    ...authStrategies(context.auth).map((auth) => auth.inputProperty),
    ...accessControlRules(context.accessControl).flatMap((rule) => [
      rule.inputProperty,
      rule.compareWithProperty,
    ]),
  ];
  const path: unknown = paths.find((one: unknown) => typeof one === 'string' && unset.test(one));
  if (path !== undefined) {
    throw new AladoConfigurationError(
      'WHOLE_BODY',
      `Route ${route} reads ${path} for authentication or access control, but its body is ` +
        `${whole === 'text' ? 'String' : 'Buffer'}, which has no ${path}`,
    );
  }
}
