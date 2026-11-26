import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { ProjectVersions, toolPackages } from './project-template';

export interface Output {
  log(line: string): void;
}

/** Files of one command, written together once every check has passed. */
export class FilePlan {
  private readonly files: Map<string, string> = new Map();
  private readonly owned: Set<string> = new Set();

  constructor(public readonly root: string) {}

  /** A new file: refused when it exists. */
  add(path: string, content: string): void {
    const absolute: string = resolve(this.root, path);
    if (existsSync(absolute)) {
      throw new Error(`${relative(this.root, absolute)} exists already: nothing was written`);
    }
    this.files.set(absolute, content);
  }

  /** A file the CLI owns (an index.ts it writes from a folder listing): replaced. */
  replace(path: string, content: string): void {
    const absolute: string = resolve(this.root, path);
    this.owned.add(absolute);
    this.files.set(absolute, content);
  }

  paths(): string[] {
    return [...this.files.keys()];
  }

  write(): void {
    for (const [
      path,
      content,
    ] of this.files) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
  }

  describe(output: Output): void {
    for (const path of this.files.keys()) {
      output.log(`  ${this.owned.has(path) && existsSync(path) ? 'update' : 'create'} ${relative(this.root, path)}`);
    }
  }
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: [
      'ignore',
      'pipe',
      'pipe',
    ],
  }).trim();
}

/** The top folder of the git work tree `dir` is in, or undefined. */
export function gitRoot(dir: string): string | undefined {
  try {
    return git(dir, [
      'rev-parse',
      '--show-toplevel',
    ]);
  } catch {
    return undefined;
  }
}

/**
 * The CLI stages what it writes and commits nothing. A work tree with uncommitted changes is refused,
 * so the staged files are the command's own: commit or stash those changes, then run it again.
 */
export function assertClean(dir: string): void {
  const root: string | undefined = gitRoot(dir);
  if (!root) {
    return;
  }
  const changes: string = git(root, [
    'status',
    '--porcelain',
  ]);
  if (changes) {
    throw new Error(
      `${root} has uncommitted changes. The CLI stages the files it writes, so it runs on a clean work tree: ` +
        'commit or stash them (git stash push --include-untracked) and run the command again',
    );
  }
}

export function gitInit(dir: string, repo?: string): void {
  git(dir, [
    'init',
    '--quiet',
  ]);
  if (repo) {
    git(dir, [
      'remote',
      'add',
      'origin',
      repo,
    ]);
  }
}

/** Stages exactly `paths` (never the whole work tree). */
export function gitAdd(dir: string, paths: string[]): void {
  const root: string | undefined = gitRoot(dir);
  if (root && paths.length) {
    git(root, [
      'add',
      '--',
      ...paths.map((path: string) => relative(root, path)),
    ]);
  }
}

/** Runs a command with its output shown; a failure is an error naming it. */
export function run(cwd: string, command: string, args: string[]): void {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed in ${cwd}`);
  }
}

/** Formats `paths` with the project's own prettier, when it is installed. */
export function format(root: string, paths: string[], output: Output): void {
  const bin: string = join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'prettier.cmd' : 'prettier');
  if (!paths.length || !existsSync(bin)) {
    return;
  }
  const result = spawnSync(
    bin,
    [
      '--write',
      '--ignore-unknown',
      '--log-level',
      'warn',
      ...paths,
    ],
    {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    },
  );
  if (result.status !== 0) {
    output.log('  prettier could not format the files: run npm run format');
  }
}

/** The folder of the nearest package.json from `dir` up, with a src/ folder: the project the CLI works on. */
export function projectRoot(dir: string): string {
  for (let current: string = resolve(dir); ; current = dirname(current)) {
    if (existsSync(join(current, 'package.json')) && existsSync(join(current, 'src'))) {
      return current;
    }
    if (dirname(current) === current) {
      throw new Error(`No Alado project here: no package.json with a src/ folder in ${dir} or above it`);
    }
  }
}

/** The names of the entries of `dir` that match, sorted; none when it does not exist. */
export function listing(dir: string, filter: (name: string, isDirectory: boolean) => boolean): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => filter(entry.name, entry.isDirectory()))
    .map((entry) => entry.name)
    .sort();
}

/** The alado version and tool versions a new project gets: the ones of this alado package. */
export function projectVersions(): ProjectVersions {
  for (let current: string = __dirname; ; current = dirname(current)) {
    const file: string = join(current, 'package.json');
    if (existsSync(file)) {
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (pkg.name === 'alado') {
        const devDependencies: Record<string, string> = {};
        for (const name of toolPackages) {
          if (pkg.devDependencies?.[name]) {
            devDependencies[name] = pkg.devDependencies[name];
          }
        }
        return { alado: pkg.version, devDependencies };
      }
    }
    if (dirname(current) === current) {
      throw new Error('The alado package.json was not found');
    }
  }
}
