import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

// .test-dist/test/unit -> the repository
const root: string = join(__dirname, '..', '..', '..');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(directory, entry.name))
      : entry.name.endsWith('.ts')
        ? [join(directory, entry.name)]
        : [],
  );
}

describe('lint', () => {
  it('the build lints the src directory, not a shell glob that stops one folder down', () => {
    const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    assert.match(scripts.build, /eslint src(\s|$)/);
    assert.doesNotMatch(scripts.build, /eslint src\/\*\*/);
  });

  it('every source file, however deep, passes the lint', async () => {
    // eslint is a dev dependency, loaded only by this test
    const { ESLint } = require('eslint');
    const results: { filePath: string; errorCount: number; messages: { line: number; message: string }[] }[] =
      await new ESLint({ cwd: root }).lintFiles(['src']);
    assert.equal(results.length, sourceFiles(join(root, 'src')).length);
    const errors: string[] = results
      .filter((result) => result.errorCount)
      .flatMap((result) => result.messages.map((m) => `${result.filePath}:${m.line} ${m.message}`));
    assert.deepEqual(errors, []);
  });
});
