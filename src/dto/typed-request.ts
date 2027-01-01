import { IncomingHttpHeaders } from 'http';
import { Request, UploadedFile } from './request';

/** What a handler reads, by request part: the same DTO classes as in @defineRequest. */
export type RequestShape = {
  path?: object;
  query?: object;
  headers?: object;
  // a DTO class for JSON, XML and form bodies; string with `body: String`, Buffer with `body: Buffer`
  body?: unknown;
  // a class with @fileUploadProperty fields; a field typed as a list may hold several files
  files?: object;
  // what the auth handlers put in request.auth, what the hooks put in request.state
  auth?: object;
  state?: object;
};

// a request part is a plain object with the fields of its DTO class, not an instance with its methods
type Fields<T> = { [K in keyof T as T[K] extends (...args: any[]) => any ? never : K]: T[K] };

type BodyOf<T> = T extends string | number | boolean | null | undefined | Uint8Array | readonly unknown[]
  ? T
  : Fields<T>;

// Node gives header names in lower case, whatever the DTO declares
type HeadersOf<T> = {
  [K in keyof IncomingHttpHeaders as K extends Lowercase<keyof T & string> ? never : K]: IncomingHttpHeaders[K];
} & { [K in keyof T as Lowercase<K & string>]: T[K] };

// parsing.repeatedFiles: 'array' gives a file sent once as it is, several as a list
type FilesOf<T> = {
  [K in keyof T]: NonNullable<T[K]> extends readonly unknown[] ? UploadedFile | UploadedFile[] : UploadedFile;
};

type AnyFields = Record<string, any>;

// never set: carries the shape for @defineRequest to compare its DTO classes with
declare const requestShape: unique symbol;

/**
 * The Request of a handler, with the types of what it declared:
 *
 *     @defineRequest({ path: IdDto, body: UserDto })
 *     async update(req: TypedRequest<{ path: IdDto; body: UserDto }>) { req.body.email }
 *
 * @defineRequest compares: a part it does not declare, or declares with another class, does not compile.
 */
export type TypedRequest<Shape extends RequestShape & { [K in Exclude<keyof Shape, keyof RequestShape>]: never }> =
  Omit<Request, keyof RequestShape | 'signal'> & {
    signal: AbortSignal;
    path: Shape extends { path: infer T } ? Fields<T> : AnyFields;
    query: Shape extends { query: infer T } ? Fields<T> : AnyFields;
    headers: Shape extends { headers: infer T } ? HeadersOf<T> : IncomingHttpHeaders;
    files: Shape extends { files: infer T } ? FilesOf<T> : Record<string, UploadedFile>;
    auth: Shape extends { auth: infer T } ? T : AnyFields;
    state: Shape extends { state: infer T } ? T : Request['state'];
    readonly [requestShape]?: Shape;
  } & (Shape extends { body: infer T } ? { body: BodyOf<T> } : Pick<Request, 'body'>);

type ComparedParts = 'path' | 'query' | 'headers' | 'body' | 'files';

type Declared<Class> = Class extends StringConstructor
  ? string
  : Class extends BufferConstructor
    ? Buffer
    : Class extends new (...args: any[]) => infer Instance
      ? Instance
      : never;

// the parts of Shape that @defineRequest(Parts) does not declare, or declares with another type
type Mismatched<Shape, Parts> = {
  [K in ComparedParts]: K extends keyof Shape
    ? K extends keyof Parts
      ? [Declared<Parts[K]>] extends [Shape[K]]
        ? never
        : K
      : K
    : never;
}[ComparedParts];

/** unknown when a handler reads what @defineRequest declares; any other request type is not compared. */
export type ReadsDeclared<Handler, Parts> = Handler extends (request: infer R, ...args: any[]) => any
  ? 0 extends 1 & R
    ? unknown
    : R extends { readonly [requestShape]?: infer Shape }
      ? [Mismatched<NonNullable<Shape>, Parts>] extends [never]
        ? unknown
        : { 'TypedRequest and @defineRequest differ in': Mismatched<NonNullable<Shape>, Parts> }
      : unknown
  : unknown;

/**
 * An element of an XML body: its children, next to the keys the parser adds. A child sent more than
 * once is a list, one sent once is not: write it as `string | string[]`.
 */
export type XmlElement<
  Children extends object = Record<string, any>,
  Attributes extends object = Record<string, string>,
> = Children & { '@ns'?: string | null; '@attrs'?: Attributes; '#text'?: string };

/** An XML element with text only: the text, or an object when the element has attributes. */
export type XmlText<Attributes extends object = Record<string, string>> =
  string | { '@ns'?: string | null; '@attrs'?: Attributes; '#text'?: string };
