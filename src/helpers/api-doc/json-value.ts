/**
 * JSON.stringify replacer for the OpenAPI document: a bigint (`example: 1n`, the minimum of a bigint()
 * field) has no JSON form and made the whole document fail. One that a number cannot hold exactly is
 * written as a string.
 */
export function jsonValue(_key: string, value: unknown): unknown {
  if (typeof value !== 'bigint') {
    return value;
  }
  const number: number = Number(value);
  return Number.isSafeInteger(number) ? number : value.toString();
}
