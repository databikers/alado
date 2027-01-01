import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(__dirname, '..', '..', '..');

// compiled in strict mode, as applications are (the tests themselves are not). Every @ts-expect-error
// is a check too: a line that compiles under it is an error
const source = `
import { Readable } from 'stream';
import {
  Request, TypedRequest, UploadedFile, XmlElement, XmlText,
  defineRequest, fileUploadProperty, validate, validateProperty,
} from 'alado';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const same = <T extends true>() => undefined as unknown as T;
declare module 'alado' { interface Request { tenant?: string } }

const error = { statusCode: 400, message: 'x' };
const field = validateProperty({ handler: validate.string().build(), error });
const upload = fileUploadProperty({} as any);

class IdDto { @field id!: number; }
class UserDto { @field email!: string; @field nick?: string; greet() { return this.email; } }
class OtherDto { @field total!: number; }
class HeadersDto { @field 'X-Page-Size'!: number; }
class LengthDto { @field 'Content-Length'!: number; }
class FilesDto { @upload avatar!: string; @upload docs!: UploadedFile[]; }
class PaymentDto {
  @field payment!: XmlElement<{ amount: XmlText<{ currency: string }>; item: string | string[] }, { id: string }>;
}
type User = { id: string };

class Controller {
  // JSON and forms
  @defineRequest({ path: IdDto, body: UserDto, query: OtherDto, headers: HeadersDto })
  async json(req: TypedRequest<{
    path: IdDto; body: UserDto; query: OtherDto; headers: HeadersDto; auth: { user: User }; state: { id: string };
  }>) {
    same<Equal<typeof req.path.id, number>>();
    same<Equal<typeof req.body.email, string>>();
    same<Equal<typeof req.body.nick, string | undefined>>();
    same<Equal<typeof req.query.total, number>>();
    same<Equal<(typeof req.headers)['x-page-size'], number>>();
    same<Equal<typeof req.headers.authorization, string | undefined>>();
    same<Equal<(typeof req.headers)['x-other'], string | string[] | undefined>>();
    same<Equal<typeof req.auth.user.id, string>>();
    same<Equal<typeof req.state.id, string>>();
    same<Equal<typeof req.tenant, string | undefined>>();
    same<Equal<typeof req.signal, AbortSignal>>();
    // @ts-expect-error a field that is not declared
    req.body.emial;
    // @ts-expect-error a plain object, not an instance of the class
    req.body.greet();
    const plain: Request = req;
    return plain;
  }

  @defineRequest({ headers: LengthDto })
  length(req: TypedRequest<{ headers: LengthDto }>) {
    same<Equal<(typeof req.headers)['content-length'], number>>();
  }

  // XML
  @defineRequest({ body: PaymentDto })
  async xml(req: TypedRequest<{ body: PaymentDto }>) {
    const { payment } = req.body;
    same<Equal<typeof payment.item, string | string[]>>();
    const id: string | undefined = payment['@attrs']?.id;
    const amount: string | undefined = typeof payment.amount === 'string' ? payment.amount : payment.amount['#text'];
    const currency = typeof payment.amount === 'string' ? undefined : payment.amount['@attrs']?.currency;
    return [id, amount, currency];
  }

  // text, bytes, files
  @defineRequest({ body: String })
  text(req: TypedRequest<{ body: string }>) { return req.body.trim(); }

  @defineRequest({ body: Buffer })
  bytes(req: TypedRequest<{ body: Buffer }>) { return req.body.readUInt8(0); }

  @defineRequest({ files: FilesDto, body: UserDto })
  files(req: TypedRequest<{ files: FilesDto; body: UserDto }>) {
    const stream: Readable = req.files.avatar.stream;
    same<Equal<typeof req.files.docs, UploadedFile | UploadedFile[]>>();
    return [stream, req.body.email];
  }

  // what was not declared keeps the types of Request
  @defineRequest({ path: IdDto })
  partly(req: TypedRequest<{ path: IdDto }>) {
    same<Equal<typeof req.body, Request['body']>>();
    return req.query.anything;
  }

  // handlers written before TypedRequest compile as they did
  @defineRequest({ body: UserDto }) a() {}
  @defineRequest({ body: UserDto }) b(req: any) {}
  @defineRequest({ body: UserDto }) c(req: Request) {}
  @defineRequest({ body: UserDto }) d(req: Request & { body: { whatever: number }; auth: { user: User } }) {}

  // @ts-expect-error another class
  @defineRequest({ body: OtherDto })
  wrong(req: TypedRequest<{ body: UserDto }>) {}

  // @ts-expect-error path is not declared
  @defineRequest({ body: UserDto })
  missing(req: TypedRequest<{ path: IdDto; body: UserDto }>) {}

  // @ts-expect-error a text, not bytes
  @defineRequest({ body: String })
  kind(req: TypedRequest<{ body: Buffer }>) {}
}

// @ts-expect-error not a part of a request
type Typo = TypedRequest<{ body: UserDto; qurey: IdDto }>;
`;

describe('TypedRequest', () => {
  it('has the types of what @defineRequest declares, and does not compile when they differ', () => {
    const dir = mkdtempSync(join(root, '.test-dist', 'typed-request-'));
    try {
      writeFileSync(join(dir, 'app.ts'), source);
      const { compilerOptions } = JSON.parse(JSON.stringify(require(join(root, 'tsconfig.json'))));
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            ...compilerOptions,
            noEmit: true,
            baseUrl: root,
            paths: { ...compilerOptions.paths, alado: ['src'] },
            typeRoots: [join(root, 'node_modules/@types')],
          },
          files: ['app.ts'],
        }),
      );
      const tsc = spawnSync(process.execPath, [
        join(root, 'node_modules/typescript/bin/tsc'),
        '-p',
        dir,
      ]);
      assert.equal(tsc.stdout.toString(), '');
      assert.equal(tsc.status, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
