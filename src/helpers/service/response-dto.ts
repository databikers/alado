import { Readable } from 'stream';
import { Response } from '@dto';
import { AnyClass } from '@options';
import { propertySchema } from '../api-doc/field-schema';
import { isRequiredValidator } from '../validate/built-in/required-input';
import { inheritedDefinitions } from './dto-definitions';
import { isReadableStream } from './is-readable-stream';

// the fields of a described object that may be sent, and what may be sent of each value (undefined: all)
type Fields = { names: string[]; nested: (Fields | undefined)[] };

/** Takes a handler's response and returns it with the declared fields of its body only. */
export type ResponseFilter = (response: Response<any>) => Response<any>;

// media types whose body is described property by property (the media type without parameters)
export function isStructured(mediaType: string): boolean {
  return (
    mediaType === 'application/json' ||
    mediaType === 'application/xml' ||
    mediaType === 'text/xml' ||
    /^application\/[\w.+-]+\+(json|xml)$/.test(mediaType)
  );
}

/**
 * What a schema lets through. A list has the fields of its items. undefined, everything: a schema that
 * names no properties says nothing about them, one with additionalProperties allows others. A shape()
 * says it by leaving additionalProperties out ({ allowUnknownKeys: true }), a strict one has false there;
 * in a schema written by hand (`byHand`) leaving it out usually means nobody thought of other fields.
 * writeOnly properties are never sent (OpenAPI 3.0, Schema Object), so one DTO can describe a request
 * and a response.
 */
function fieldsOf(schema: any, byHand: boolean): Fields | undefined {
  if (!schema || typeof schema !== 'object') {
    return undefined;
  }
  if (schema.items) {
    return fieldsOf(schema.items, byHand);
  }
  const { properties, additionalProperties } = schema;
  const open: boolean = byHand ? Boolean(additionalProperties) : additionalProperties !== false;
  if (!properties || open || !Object.keys(properties).length) {
    return undefined;
  }
  const names: string[] = Object.keys(properties).filter((name: string) => properties[name]?.writeOnly !== true);
  return { names, nested: names.map((name: string) => fieldsOf(properties[name], byHand)) };
}

/** The part of `value` that `fields` name, read as JSON.stringify reads it: toJSON() first, own properties only. */
function pick(value: any, fields: Fields, key: string): any {
  let source: any = value;
  if (source !== null && typeof source === 'object' && typeof source.toJSON === 'function') {
    source = source.toJSON(key);
  }
  if (source === null || typeof source !== 'object') {
    return source;
  }
  if (Array.isArray(source)) {
    return source.map((item: any, i: number) => pick(item, fields, String(i)));
  }
  const picked: Record<string, any> = {};
  for (let i: number = 0; i < fields.names.length; i++) {
    const name: string = fields.names[i];
    if (Object.prototype.propertyIsEnumerable.call(source, name)) {
      const nested: Fields | undefined = fields.nested[i];
      picked[name] = nested === undefined ? source[name] : pick(source[name], nested, name);
    }
  }
  return picked;
}

// sent as they are, not as JSON
function isSentAsIs(body: any): boolean {
  return (
    body === null ||
    typeof body !== 'object' ||
    ArrayBuffer.isView(body) ||
    body instanceof ArrayBuffer ||
    body instanceof SharedArrayBuffer ||
    (typeof body.pipe === 'function' && isReadableStream(body as Readable))
  );
}

const isSuccess = (statusCode: number): boolean => statusCode >= 200 && statusCode < 300;

function filterOf(declaredStatus: number, fields: Fields): ResponseFilter {
  return (response: Response<any>): Response<any> => {
    // a handler that declares 200 and answers 201 sends the same data; its 404 { message } does not
    const statusCode: number = (response.statusCode as number) | 0;
    const applies: boolean = statusCode === declaredStatus || (isSuccess(declaredStatus) && isSuccess(statusCode));
    if (!applies || isSentAsIs(response.body)) {
      return response;
    }
    return { ...response, body: pick(response.body, fields, '') };
  };
}

/**
 * A response whose `body` is a DTO class, or a list with one, `[UserDto]`: the same response with the
 * schema of the class as its body, for the OpenAPI document, and the filter that keeps undeclared
 * fields out of what is sent. undefined for an example object, which documents the response only.
 */
export function responseDto(
  declared: Response<any>,
  route: string,
): { response: Response<any>; filter: ResponseFilter } | undefined {
  const { body, headers, statusCode } = declared;
  const isList: boolean = Array.isArray(body);
  const list: any[] = isList ? (body as any[]) : [body];
  const contentType: string | undefined = Object.entries(headers || {}).find(
    ([name]) => name.toLowerCase() === 'content-type',
  )?.[1] as string | undefined;
  if (contentType !== undefined && !isStructured(String(contentType).split(';')[0].trim().toLowerCase())) {
    // a file or a text: there are no fields to send or to leave out
    return undefined;
  }
  if (isList && list.length && list.includes(undefined)) {
    throw new Error(`Response of ${route}: the body lists undefined instead of a DTO class (an import cycle?)`);
  }
  if (!list.some((item: unknown) => typeof item === 'function')) {
    return undefined;
  }
  if (list.length > 1) {
    throw new Error(`Response of ${route}: a list of DTOs is written with one class, [UserDto]`);
  }
  const dto: AnyClass = list[0];
  const definitions: Record<string, any> | undefined = inheritedDefinitions(dto);
  if (!definitions) {
    throw new Error(
      `Response of ${route}: ${dto.name || 'the class'} has no field with @documentProperty or @validateProperty, ` +
        `so there is nothing to send`,
    );
  }
  const schema: any = { type: 'object', properties: {} };
  const required: string[] = [];
  // without the writeOnly ones; empty when every field is: nothing may be sent then
  const fields: Fields = { names: [], nested: [] };
  for (const name of Object.keys(definitions)) {
    const definition: any = definitions[name];
    schema.properties[name] = propertySchema(definition);
    if (definition.validation?.required || isRequiredValidator(definition.validation?.handler)) {
      required.push(name);
    }
    if (schema.properties[name].writeOnly !== true) {
      const written: any = definition.openApiDoc?.schema;
      fields.names.push(name);
      fields.nested.push(fieldsOf(schema.properties[name], Boolean(written?.properties || written?.items)));
    }
  }
  if (required.length) {
    schema.required = required;
  }
  return {
    response: { ...declared, body: isList ? [schema] : schema },
    filter: filterOf(statusCode, fields),
  };
}
