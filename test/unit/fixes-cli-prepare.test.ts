import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { packageJson } from '../../src/cli/project-template';

describe('the prepare script of a generated project', () => {
  it('does not fail where husky is not installed (npm ci --omit=dev)', () => {
    const { content } = packageJson('shop', { alado: '1.0.0', devDependencies: {} }, undefined);
    const { scripts } = JSON.parse(content);
    assert.match(scripts.prepare, /^husky /);
    const result = spawnSync('/bin/sh', [
      '-c',
      scripts.prepare.replace('husky', 'husky-that-is-not-installed'),
    ]);
    assert.equal(result.status, 0);
  });
});
