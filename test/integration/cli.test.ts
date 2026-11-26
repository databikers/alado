import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/cli/cli';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=alado-test',
      '-c',
      'user.email=alado-test@databikers.com',
      ...args,
    ],
    {
      cwd,
      encoding: 'utf8',
    },
  ).trim();

function cli(cwd: string, ...argv: string[]): { code: number; out: string } {
  const lines: string[] = [];
  const code: number = main(argv, cwd, { log: (line: string) => lines.push(line) });
  return { code, out: lines.join('\n') };
}

const staged = (cwd: string): string[] => git(cwd, 'diff', '--cached', '--name-only').split('\n').filter(Boolean);

describe('alado CLI', () => {
  let dir: string;
  let project: string;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'alado-cli-'));
    project = join(dir, 'shop');
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  it('init writes the project, runs git init with origin and stages every file', () => {
    const { code, out } = cli(
      dir,
      'init',
      'shop',
      '--repo=git@github.com:databikers/shop.git',
      '--modules=user,order-item',
      '--authentications=bearer',
      '--access-controls=basic,admin',
      '--no-install',
    );
    assert.equal(code, 0, out);
    for (const file of [
      'package.json',
      'tsconfig.json',
      'eslint.config.mjs',
      '.prettierrc',
      '.editorconfig',
      '.gitignore',
      '.husky/pre-commit',
      'src/main.ts',
      'src/config/server.options.ts',
      'src/auth/bearer.auth.ts',
      'src/access-control/basic.access-control.ts',
      'src/access-control/admin.access-control.ts',
      'src/modules/index.ts',
      'src/modules/user/user.controller.ts',
      'src/modules/user/dto/user-id.dto.ts',
      'src/modules/order-item/order-item.controller.ts',
    ]) {
      assert.ok(existsSync(join(project, file)), file);
      assert.ok(staged(project).includes(file), `${file} staged`);
    }
    assert.equal(git(project, 'config', '--get', 'remote.origin.url'), 'git@github.com:databikers/shop.git');
    assert.throws(() => git(project, 'rev-parse', 'HEAD'), 'nothing is committed');
    const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
    const own = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8'));
    assert.equal(pkg.dependencies.alado, `^${own.version}`);
    assert.equal(pkg.devDependencies.typescript, own.devDependencies.typescript);
    assert.equal(pkg.devDependencies.husky, own.devDependencies.husky);
    assert.match(readFileSync(join(project, 'tsconfig.json'), 'utf8'), /"experimentalDecorators": true/);
    assert.match(readFileSync(join(project, 'src/auth/index.ts'), 'utf8'), /export \* from '\.\/bearer\.auth';/);
    git(project, 'commit', '--quiet', '--no-verify', '-m', 'init');
  });

  it('init still writes and stages the project when npm install fails, and exits with 1', () => {
    // an npm that fails, first on the PATH
    const bin: string = join(dir, 'failing-bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const path: string | undefined = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    let result: { code: number; out: string };
    try {
      result = cli(dir, 'init', 'offline', '--modules=user');
    } finally {
      process.env.PATH = path;
    }
    assert.equal(result.code, 1);
    assert.match(result.out, /npm install failed in .*offline.*the project is written and staged/s);
    assert.match(result.out, /Next:\n {2}cd offline\n {2}npm install\n/);
    const offline: string = join(dir, 'offline');
    assert.ok(staged(offline).includes('src/modules/user/user.controller.ts'));
    assert.ok(staged(offline).includes('package.json'));
  });

  it('init refuses a folder that is not empty', () => {
    const { code, out } = cli(dir, 'init', 'shop', '--no-install');
    assert.equal(code, 1);
    assert.match(out, /is not empty/);
  });

  it('create module adds the module and registers its controller', () => {
    const { code, out } = cli(project, 'create', 'module', 'invoice', '--id=objectId');
    assert.equal(code, 0, out);
    assert.match(readFileSync(join(project, 'src/modules/invoice/dto/invoice-id.dto.ts'), 'utf8'), /objectId\(\)/);
    const index: string = readFileSync(join(project, 'src/modules/index.ts'), 'utf8');
    assert.match(index, /InvoiceController,\n {2}OrderItemController,\n {2}UserController,/);
    assert.deepEqual(staged(project).sort(), [
      'src/modules/index.ts',
      'src/modules/invoice/dto/index.ts',
      'src/modules/invoice/dto/invoice-id.dto.ts',
      'src/modules/invoice/index.ts',
      'src/modules/invoice/invoice.controller.ts',
    ]);
    git(project, 'commit', '--quiet', '--no-verify', '-m', 'invoice');
  });

  it('refuses to run with uncommitted changes, and writes nothing', () => {
    writeFileSync(join(project, 'notes.txt'), 'draft');
    const { code, out } = cli(project, 'create', 'module', 'payment');
    assert.equal(code, 1);
    assert.match(out, /uncommitted changes.*git stash push --include-untracked/s);
    assert.equal(existsSync(join(project, 'src/modules/payment')), false);
    rmSync(join(project, 'notes.txt'));
  });

  it('create dto writes the DTO into the module and its index, from a sub-folder too', () => {
    const { code, out } = cli(
      join(project, 'src/modules'),
      'create',
      'dto',
      'CreateUser',
      'user',
      '--properties=name!,email!',
    );
    assert.equal(code, 0, out);
    assert.match(out, /email: email \(from its name/);
    assert.match(
      readFileSync(join(project, 'src/modules/user/dto/create-user.dto.ts'), 'utf8'),
      /export class CreateUserDto \{/,
    );
    assert.equal(
      readFileSync(join(project, 'src/modules/user/dto/index.ts'), 'utf8'),
      "export * from './create-user.dto';\nexport * from './user-id.dto';\n",
    );
    git(project, 'commit', '--quiet', '--no-verify', '-m', 'dto');
  });

  it('never replaces a file it did not write, and a dry run writes nothing', () => {
    let result = cli(project, 'create', 'dto', 'create-user-dto', 'user');
    assert.equal(result.code, 1);
    assert.match(result.out, /create-user\.dto\.ts exists already/);
    result = cli(project, 'create', 'auth', 'api-key', '--dry-run');
    assert.equal(result.code, 0);
    assert.match(result.out, /create src\/auth\/api-key\.auth\.ts/);
    assert.equal(existsSync(join(project, 'src/auth/api-key.auth.ts')), false);
    result = cli(project, 'create', 'dto', 'Order', 'nope');
    assert.equal(result.code, 1);
    assert.match(result.out, /No module nope/);
  });

  it('create auth and create access-control add a stub to their index', () => {
    assert.equal(cli(project, 'create', 'auth', 'api-key').code, 0);
    assert.match(readFileSync(join(project, 'src/auth/api-key.auth.ts'), 'utf8'), /inputProperty: 'headers.x-api-key'/);
    git(project, 'commit', '--quiet', '--no-verify', '-m', 'auth');
    assert.equal(cli(project, 'create', 'access-control', 'owner').code, 0);
    assert.equal(
      readFileSync(join(project, 'src/access-control/index.ts'), 'utf8'),
      "export * from './admin.access-control';\nexport * from './basic.access-control';\nexport * from './owner.access-control';\n",
    );
  });

  it('answers usage errors with exit code 1 and --version with the alado version', () => {
    const empty: string = join(dir, 'empty');
    mkdirSync(empty);
    assert.equal(cli(empty, 'deploy').code, 1);
    assert.equal(cli(empty, 'create', 'module', 'user').code, 1);
    assert.equal(cli(empty, '--unknown').code, 1);
    assert.equal(cli(empty).code, 1);
    const version = cli(empty, '--version');
    assert.equal(version.code, 0);
    assert.equal(version.out, JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')).version);
  });
});
