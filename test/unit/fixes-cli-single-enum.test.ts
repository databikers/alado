import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dtoSource } from '../../src/cli/dto-template';
import { parseProperties } from '../../src/cli/properties';

describe('an enum with one value in a generated DTO', () => {
  it('is written the way the lint of the project asks for', () => {
    const source = dtoSource('KindDto', parseProperties('kind:enum:a,role:enum:x/y'));
    assert.match(source, /\n {2}kind = 'a' as const;/);
    assert.match(source, /\n {2}role: 'x' \| 'y' = 'x';/);
  });
});
