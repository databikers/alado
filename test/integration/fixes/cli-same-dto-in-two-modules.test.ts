import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../../src/cli/cli';

const root = join(__dirname, '..', '..', '..', '..');

describe('a DTO of the same name in two modules of a generated project', () => {
  it('compiles', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alado-cli-dto-'));
    try {
      const lines: string[] = [];
      const run = (...argv: string[]) =>
        assert.equal(main(argv, dir, { log: (line: string) => lines.push(line) }), 0, lines.join('\n'));
      run('init', '--modules=user,order', '--no-install');
      // the clean work tree `create` asks for is about git: without a repository it does not
      rmSync(join(dir, '.git'), { recursive: true });
      run('create', 'dto', 'Create', 'user', '--properties=name!');
      run('create', 'dto', 'Create', 'order', '--properties=total:number!');
      // the compiler and alado's own sources in place of an installed package
      symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
      writeFileSync(
        join(dir, 'tsconfig.check.json'),
        JSON.stringify({
          extends: './tsconfig.json',
          compilerOptions: { noEmit: true, paths: { '@/*': ['src/*'], alado: ['alado.d.ts'] } },
          include: ['src/**/*'],
        }),
      );
      const names = [
        'HttpError',
        'Request',
        'Response',
        'TypedRequest',
        'AladoServerOptions',
        'InitializeApplicationOptions',
        'defineRequest',
        'defineResponse',
        'del',
        'get',
        'initializeApplication',
        'patch',
        'post',
        'put',
        'query',
        'validate',
        'validateProperty',
      ];
      const types = [
        'Request',
        'Response<T>',
        'TypedRequest<T>',
        'AladoServerOptions',
      ];
      writeFileSync(
        join(dir, 'alado.d.ts'),
        [
          ...names
            .filter((n) => !types.some((t) => t.startsWith(n)) && n !== 'InitializeApplicationOptions')
            .map((n) => `export const ${n}: any;`),
          ...types.map((t) => `export type ${t} = any;`),
          'export type InitializeApplicationOptions = { controllers: any[] };',
        ].join('\n'),
      );
      const tsc = spawnSync(process.execPath, [
        join(root, 'node_modules/typescript/bin/tsc'),
        '-p',
        join(dir, 'tsconfig.check.json'),
      ]);
      assert.equal(tsc.stdout.toString(), '');
      assert.equal(tsc.status, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
