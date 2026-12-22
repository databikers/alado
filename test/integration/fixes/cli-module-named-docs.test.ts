import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../../src/cli/cli';

describe('a module on the path of the API docs', () => {
  it('is refused: the project would not start', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alado-cli-docs-'));
    try {
      const lines: string[] = [];
      const run = (...argv: string[]) => main(argv, dir, { log: (line: string) => lines.push(line) });
      assert.equal(run('init', 'shop', '--modules=user,docs', '--no-install'), 1);
      assert.match(lines.join('\n'), /GET \/docs is the path of the API docs/);
      assert.equal(existsSync(join(dir, 'shop')), false);
      writeFileSync(join(dir, 'package.json'), '{}');
      mkdirSync(join(dir, 'src/config'), { recursive: true });
      assert.equal(run('create', 'module', 'docs'), 1);
      writeFileSync(join(dir, 'src/config/server.options.ts'), "openApiDoc: { enable: true, route: '/api-docs/' }");
      assert.equal(run('create', 'module', 'docs'), 0, 'the docs are elsewhere');
      assert.equal(run('create', 'module', 'api-docs'), 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
