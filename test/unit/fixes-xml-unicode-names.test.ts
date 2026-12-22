import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { xmlParser } from '../../src/helpers/parser/xml-parser';

describe('XML names outside ASCII', () => {
  it('are read, in elements and attributes', () => {
    assert.deepEqual(xmlParser('<\u0438\u043c\u044f>x</\u0438\u043c\u044f>'), { '\u0438\u043c\u044f': 'x' });
    const a: any = xmlParser('<a \u00e9t\u00e9="1" b="2"><\u540d\u524d/></a>');
    assert.deepEqual({ ...a.a['@attrs'] }, { '\u00e9t\u00e9': '1', b: '2' });
    assert.equal(a.a['\u540d\u524d'], '');
    assert.throws(() => xmlParser('<1a/>'), /Malformed XML/);
    assert.throws(() => xmlParser('<\u00d7/>'), /Malformed XML/);
  });

  it('take linear time', () => {
    const started = Date.now();
    assert.throws(() => xmlParser(`<a ${'\u00e9'.repeat(200000)}`));
    assert.ok(Date.now() - started < 1000);
  });
});
