import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('alado bin', () => {
  it('is made executable by the build, so npx alado runs it from a checkout too', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'));
    const bin: string = pkg.bin.alado;
    assert.equal(bin, 'dist/cli/bin.js');
    const steps: string[] = pkg.scripts.build.split(' && ');
    const chmod: number = steps.findIndex((step: string) => step.includes(`chmodSync('${bin}', 0o755)`));
    assert.ok(chmod > steps.indexOf('tsc-alias'), 'after the bin is written');
  });

  it('starts with a node shebang', () => {
    const source: string = readFileSync(join(__dirname, '../../../src/cli/bin.ts'), 'utf8');
    assert.ok(source.startsWith('#!/usr/bin/env node\n'));
  });
});
