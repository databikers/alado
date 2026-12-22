import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../../src/cli/cli';

describe('lines written by hand in an index.ts the CLI updates', () => {
  it('stay', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alado-cli-index-'));
    try {
      const run = (...argv: string[]) => assert.equal(main(argv, dir, { log() {} }), 0);
      writeFileSync(join(dir, 'package.json'), '{}');
      mkdirSync(join(dir, 'src/auth'), { recursive: true });
      const index = join(dir, 'src/auth/index.ts');
      run('create', 'auth', 'zeta');
      run('create', 'auth', 'alpha');
      assert.equal(
        readFileSync(index, 'utf8'),
        "export * from './alpha.auth';\nexport * from './zeta.auth';\n",
        'sorted while it is only the CLI writing it',
      );
      writeFileSync(
        index,
        "// shared\nexport * from './helper';\nexport * from './alpha.auth';\nexport { zetaAuth } from './zeta.auth';\n" +
          "export * from './gone.auth';\n",
      );
      run('create', 'auth', 'bearer');
      assert.equal(
        readFileSync(index, 'utf8'),
        "// shared\nexport * from './helper';\nexport * from './alpha.auth';\nexport { zetaAuth } from './zeta.auth';\n" +
          "export * from './bearer.auth';\n",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
