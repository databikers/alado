import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

import { dtoSource } from './dto-template';
import { kebabCase, nameList, packageName, pascalCase } from './names';
import {
  IdType,
  accessControlSource,
  authSource,
  barrel,
  controllerSource,
  editorconfig,
  eslintConfig,
  gitignore,
  huskyPreCommit,
  idDtoSource,
  idTypes,
  mainSource,
  moduleIndexSource,
  modulesIndexSource,
  packageJson,
  prettierignore,
  prettierrc,
  serverOptionsSource,
  tsconfigJson,
} from './project-template';
import { PropertySpec, parseProperties } from './properties';
import {
  FilePlan,
  Output,
  assertClean,
  format,
  gitAdd,
  gitInit,
  gitRoot,
  listing,
  projectRoot,
  projectVersions,
  run,
} from './workspace';

export type CommandOptions = {
  cwd: string;
  output: Output;
  dryRun: boolean;
  install: boolean;
  repo?: string;
  modules?: string;
  authentications?: string;
  accessControls?: string;
  properties?: string;
  id?: string;
};

function idType(value: string | undefined): IdType {
  const id: string = value ?? 'uuid';
  if (!idTypes.includes(id as IdType)) {
    throw new Error(`--id should be one of ${idTypes.join(', ')}`);
  }
  return id as IdType;
}

// the path of the API docs of a project, from the options file alado init wrote; '/docs' for a new one
function docsRoute(root: string): string {
  const file: string = join(root, 'src/config/server.options.ts');
  const route: string | undefined = existsSync(file)
    ? /\broute:\s*['"`]([^'"`]*)['"`]/.exec(readFileSync(file, 'utf8'))?.[1]
    : undefined;
  return `/${(route ?? '/docs').replace(/^\/+|\/+$/g, '')}`;
}

function addModule(plan: FilePlan, module: string, id: IdType): void {
  if (`/${module}` === docsRoute(plan.root)) {
    // the application would refuse to start: ROUTE_RESERVED_FOR_OPEN_API
    throw new Error(
      `GET /${module} is the path of the API docs (openApiDoc.route in src/config/server.options.ts): ` +
        'give the module another name, or change that route first',
    );
  }
  const dir: string = `src/modules/${module}`;
  plan.add(`${dir}/index.ts`, moduleIndexSource(module));
  plan.add(`${dir}/${module}.controller.ts`, controllerSource(module));
  plan.add(`${dir}/dto/${module}-id.dto.ts`, idDtoSource(module, id));
  plan.add(`${dir}/dto/index.ts`, barrel([`./${module}-id.dto`]));
}

// the module folders of a project (those with a <name>.controller.ts), plus the ones being added
function modulesOf(root: string, adding: string[]): string[] {
  const dir: string = join(root, 'src/modules');
  const existing: string[] = listing(dir, (name: string, isDirectory: boolean) => {
    return isDirectory && existsSync(join(dir, name, `${name}.controller.ts`));
  });
  return [
    ...new Set([
      ...existing,
      ...adding,
    ]),
  ];
}

// "./<file without .ts>" of the files in `dir` ending with `suffix`, plus the ones being added
function barrelOf(dir: string, suffix: string, adding: string[]): string[] {
  const existing: string[] = listing(
    dir,
    (name: string, isDirectory: boolean) => !isDirectory && name.endsWith(suffix),
  );
  return [
    ...new Set([
      ...existing,
      ...adding,
    ]),
  ]
    .sort()
    .map((file: string) => `./${file.replace(/\.ts$/, '')}`);
}

/**
 * An index.ts with an `export *` line for each of `files`. Lines written by hand (`./helper`) stay; only a
 * line for a file with `suffix` that no longer exists is dropped. With no lines of its own it is written
 * anew, sorted.
 */
function mergedBarrel(path: string, files: string[], suffix: string): string {
  const current: string = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const generated: RegExp = /^\s*export \* from ['"](\.\/[^'"]+)['"];?\s*$/;
  const ending: string = suffix.replace(/\.ts$/, '');
  const lines: string[] = current.split(/\r?\n/);
  const isGenerated = (line: string): boolean => generated.exec(line)?.[1].endsWith(ending) === true;
  const own: string[] = lines.filter(
    (line: string) => line.trim() && line.trim() !== 'export {};' && !isGenerated(line),
  );
  if (!own.length) {
    return barrel(files);
  }
  const kept: string[] = lines.filter((line: string) => {
    const file: string | undefined = generated.exec(line)?.[1];
    return line.trim() !== 'export {};' && (file === undefined || !file.endsWith(ending) || files.includes(file));
  });
  const text: string = kept.join('\n').trimEnd();
  // a file exported by hand (`export { userAuth } from './user.auth'`) is not exported twice
  const missing: string[] = files.filter((file: string) => !text.includes(`'${file}'`) && !text.includes(`"${file}"`));
  return missing.length ? `${text}\n${barrel(missing)}` : `${text}\n`;
}

function finish(plan: FilePlan, options: CommandOptions, root: string): void {
  plan.describe(options.output);
  if (options.dryRun) {
    options.output.log('Dry run: nothing was written.');
    return;
  }
  plan.write();
  format(root, plan.paths(), options.output);
  gitAdd(root, plan.paths());
  if (gitRoot(root)) {
    options.output.log('The files are staged, not committed.');
  }
}

// what `npm init` and `npm install alado` leave in a folder: alado init may run there
const npmEntries: Set<string> = new Set([
  'package.json',
  'package-lock.json',
  'node_modules',
  '.git',
]);

/**
 * alado init [path]: a new project with its modules, auth strategies and access controls, in `path`
 * or the current folder. The folder is new, empty, or has only what `npm install alado` writes:
 * its package.json is kept and completed.
 */
export function init(path: string | undefined, options: CommandOptions): void {
  const root: string = resolve(options.cwd, path ?? '.');
  const entries: string[] = existsSync(root) ? readdirSync(root) : [];
  const others: string[] = entries.filter((entry: string) => !npmEntries.has(entry));
  if (others.length) {
    throw new Error(
      `${root} has files already (${others.slice(0, 5).join(', ')}${others.length > 5 ? ', ...' : ''}): ` +
        'alado init creates a project in a new or empty folder, or one with only package.json and node_modules',
    );
  }
  let existing: Record<string, any> | undefined;
  if (entries.includes('package.json')) {
    try {
      existing = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    } catch {
      throw new Error(`${join(root, 'package.json')} is not valid JSON: nothing was written`);
    }
    if (existing?.type === 'module') {
      throw new Error(
        `${join(root, 'package.json')} has "type": "module"; an Alado project is compiled to CommonJS: ` +
          'remove it (or set "commonjs") and run alado init again',
      );
    }
  }
  const name: string = packageName(existing?.name ? String(existing.name) : basename(root));
  const outer: string | undefined = existsSync(root) ? gitRoot(root) : undefined;
  if (outer && options.repo) {
    throw new Error(`${root} is inside the git repository ${outer}: --repo cannot add a remote there`);
  }
  // no repository URL starts with '-': such a value is a mistyped option, refused before anything is written
  if (options.repo !== undefined && (!options.repo.trim() || options.repo.trim().startsWith('-'))) {
    throw new Error(`--repo "${options.repo}" is not a repository URL: nothing was written`);
  }
  const modules: string[] = nameList(options.modules);
  const auths: string[] = nameList(options.authentications);
  const accessControls: string[] = nameList(options.accessControls);
  const id: IdType = idType(options.id);

  const plan: FilePlan = new FilePlan(root);
  const pkg = packageJson(
    name,
    projectVersions(),
    options.repo,
    existing,
    Boolean(existing?.main) && existsSync(join(root, String(existing?.main))),
  );
  if (existing) {
    plan.replace('package.json', pkg.content);
  } else {
    plan.add('package.json', pkg.content);
  }
  plan.add('tsconfig.json', tsconfigJson);
  // .mjs: the config is an ES module in a CommonJS project, as Node would otherwise warn on every run
  plan.add('eslint.config.mjs', eslintConfig);
  plan.add('.prettierrc', prettierrc);
  plan.add('.prettierignore', prettierignore);
  plan.add('.editorconfig', editorconfig);
  plan.add('.gitignore', gitignore);
  plan.add('.husky/pre-commit', huskyPreCommit);
  plan.add('src/main.ts', mainSource());
  plan.add('src/config/index.ts', barrel(['./server.options']));
  plan.add('src/config/server.options.ts', serverOptionsSource(name));
  plan.add('src/auth/index.ts', barrel(auths.map((auth: string) => `./${auth}.auth`)));
  for (const auth of auths) {
    plan.add(`src/auth/${auth}.auth.ts`, authSource(auth));
  }
  plan.add(
    'src/access-control/index.ts',
    barrel(accessControls.map((accessControl: string) => `./${accessControl}.access-control`)),
  );
  for (const accessControl of accessControls) {
    plan.add(`src/access-control/${accessControl}.access-control.ts`, accessControlSource(accessControl));
  }
  for (const module of modules) {
    addModule(plan, module, id);
  }
  plan.add('src/modules/index.ts', modulesIndexSource(modules));

  options.output.log(`Creating ${name} in ${root}`);
  for (const field of pkg.kept) {
    options.output.log(`  kept ${field} of package.json: the generated project expects ${field} as alado writes it`);
  }
  if (options.dryRun) {
    plan.describe(options.output);
    options.output.log(
      `Dry run: nothing was written${outer ? '' : `; git init${options.repo ? ` with origin ${options.repo}` : ''}`}` +
        `${options.install ? ' and npm install' : ''} would follow.`,
    );
    return;
  }
  plan.write();
  if (!outer) {
    // before npm install: its prepare script (husky) sets the hooks up in the repository
    gitInit(root, options.repo);
  }
  // a failed install (offline, a registry error) still leaves the project written and staged
  let installed: boolean = false;
  if (options.install) {
    try {
      run(root, process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install']);
      installed = true;
    } catch {
      installed = false;
    }
  }
  plan.describe(options.output);
  format(root, plan.paths(), options.output);
  const lockfile: string = join(root, 'package-lock.json');
  gitAdd(
    root,
    existsSync(lockfile)
      ? [
          ...plan.paths(),
          lockfile,
        ]
      : plan.paths(),
  );
  options.output.log('');
  options.output.log('The files are staged, not committed. Next:');
  if (relative(options.cwd, root)) {
    options.output.log(`  cd ${relative(options.cwd, root)}`);
  }
  if (!installed) {
    options.output.log('  npm install');
  }
  options.output.log('  npm run build && npm start');
  if (options.install && !installed) {
    throw new Error(
      `npm install failed in ${root} (its output is above): the project is written and staged, run it again there`,
    );
  }
}

/** alado create module <module>: a module with its CRUD routes, registered in src/modules/index.ts. */
export function createModule(name: string | undefined, options: CommandOptions): void {
  if (!name) {
    throw new Error('alado create module needs the name of the module: alado create module <module>');
  }
  const root: string = projectRoot(options.cwd);
  const module: string = kebabCase(name);
  assertClean(root);
  const plan: FilePlan = new FilePlan(root);
  addModule(plan, module, idType(options.id));
  plan.replace('src/modules/index.ts', modulesIndexSource(modulesOf(root, [module])));
  finish(plan, options, root);
}

/** alado create dto <name> <module> --properties=...: a DTO in the module's dto/ folder. */
export function createDto(name: string | undefined, module: string | undefined, options: CommandOptions): void {
  if (!name || !module) {
    throw new Error('alado create dto needs a name and a module: alado create dto <name> <module> --properties=...');
  }
  const root: string = projectRoot(options.cwd);
  const moduleDir: string = join(root, 'src/modules', kebabCase(module));
  if (!existsSync(moduleDir)) {
    throw new Error(
      `No module ${kebabCase(module)} in ${join(root, 'src/modules')}: alado create module ${kebabCase(module)}`,
    );
  }
  const base: string = kebabCase(name.replace(/-?dto$/i, ''));
  const className: string = `${pascalCase(base)}Dto`;
  const file: string = `${base}.dto.ts`;
  const specs: PropertySpec[] = parseProperties(options.properties);
  assertClean(root);
  const plan: FilePlan = new FilePlan(root);
  const dtoDir: string = relative(root, join(moduleDir, 'dto'));
  plan.add(`${dtoDir}/${file}`, dtoSource(className, specs));
  plan.replace(
    `${dtoDir}/index.ts`,
    mergedBarrel(join(moduleDir, 'dto/index.ts'), barrelOf(join(moduleDir, 'dto'), '.dto.ts', [file]), '.dto.ts'),
  );
  for (const spec of specs.filter((s: PropertySpec) => s.inferred)) {
    options.output.log(`  ${spec.name}: ${spec.type} (from its name; give name:type for another)`);
  }
  finish(plan, options, root);
}

/** alado create auth <name>: an authentication strategy that refuses every request until implemented. */
export function createAuth(name: string | undefined, options: CommandOptions): void {
  if (!name) {
    throw new Error('alado create auth needs a name: alado create auth <name>');
  }
  const root: string = projectRoot(options.cwd);
  const auth: string = kebabCase(name);
  assertClean(root);
  const plan: FilePlan = new FilePlan(root);
  plan.add(`src/auth/${auth}.auth.ts`, authSource(auth));
  plan.replace(
    'src/auth/index.ts',
    mergedBarrel(
      join(root, 'src/auth/index.ts'),
      barrelOf(join(root, 'src/auth'), '.auth.ts', [`${auth}.auth.ts`]),
      '.auth.ts',
    ),
  );
  finish(plan, options, root);
}

/** alado create access-control <name>: an access control that refuses every request until implemented. */
export function createAccessControl(name: string | undefined, options: CommandOptions): void {
  if (!name) {
    throw new Error('alado create access-control needs a name: alado create access-control <name>');
  }
  const root: string = projectRoot(options.cwd);
  const accessControl: string = kebabCase(name);
  assertClean(root);
  const plan: FilePlan = new FilePlan(root);
  plan.add(`src/access-control/${accessControl}.access-control.ts`, accessControlSource(accessControl));
  plan.replace(
    'src/access-control/index.ts',
    mergedBarrel(
      join(root, 'src/access-control/index.ts'),
      barrelOf(join(root, 'src/access-control'), '.access-control.ts', [`${accessControl}.access-control.ts`]),
      '.access-control.ts',
    ),
  );
  finish(plan, options, root);
}
