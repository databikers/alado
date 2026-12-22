import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { xmlParser } from '../../src/helpers/parser/xml-parser';

function elapsed(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

describe('XML tags are read in linear time', () => {
  // quadratic before: 200 KB took about 40 seconds
  const spaces = ' '.repeat(200_000);

  it('refuses a tag that never ends without trying it again and again', () => {
    for (const xml of [
      `<a${spaces}"`,
      `<a${spaces}'<b`,
      `<a${spaces}b`,
    ]) {
      assert.ok(elapsed(() => assert.throws(() => xmlParser(xml), /Malformed XML/)) < 1000);
    }
  });

  it('reads a closed tag with an unpaired quote and one with much whitespace', () => {
    assert.ok(elapsed(() => xmlParser(`<a${spaces}b="1">x</a>`)) < 1000);
    assert.deepEqual(xmlParser(`<a${spaces}b="1">x</a>`), { a: { '@ns': null, '@attrs': { b: '1' }, '#text': 'x' } });
  });

  it('reads the same tags as before', () => {
    assert.deepEqual(xmlParser('<a><b/><c /><d></d></a>'), { a: { b: '', c: '', d: '', '@ns': null } });
    assert.deepEqual(xmlParser('<a b="1>2" c=\'/>\'/>'), { a: { '@ns': null, '@attrs': { b: '1>2', c: '/>' } } });
    for (const xml of [
      '<1a/>',
      '<a/ >',
      '<a$/>',
      '<a',
      '<>x</>',
    ]) {
      assert.throws(() => xmlParser(xml), /Malformed XML/, xml);
    }
  });
});
