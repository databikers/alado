import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { xmlParser } from '../../src/helpers/parser/xml-parser';

describe('spaces inside a CDATA section', () => {
  it('are kept, the text around it is trimmed', () => {
    assert.deepEqual(xmlParser('<a><![CDATA[  x  ]]></a>'), { a: '  x  ' });
    assert.deepEqual(xmlParser('<a>\n  <![CDATA[ x\n]]>\n</a>'), { a: ' x\n' });
    assert.deepEqual(xmlParser('<a>  b <![CDATA[ c ]]> d  </a>'), { a: 'b  c d' });
    assert.deepEqual(xmlParser('<a>  b  </a>'), { a: 'b' });
    assert.equal((xmlParser('<a k="1"><![CDATA[ x ]]></a>') as any).a['#text'], ' x ');
  });
});
