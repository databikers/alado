import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parsePartHeaders } from '../../src/helpers/parser/body-parser';

describe('a quote in the name of an uploaded file, as browsers send it', () => {
  const read = (disposition: string) => parsePartHeaders(`Content-Disposition: form-data; ${disposition}`);

  it('is decoded, other percent signs are left alone', () => {
    assert.equal(read('name="f"; filename="my %22photo%22.png"').filename, 'my "photo".png');
    assert.equal(read('name="a%22b"').name, 'a"b');
    assert.equal(read('name="f"; filename="100%25 done %41.txt"').filename, '100%25 done %41.txt');
    assert.equal(read('name="f"; filename="a%0D%0Ab.txt"').filename, 'ab.txt', 'line breaks are removed');
    assert.equal(read('name="f"; filename="a\\"b.txt"').filename, 'a"b.txt');
  });
});
