import { parseArgs } from 'node:util';

import { CommandOptions, createAccessControl, createAuth, createDto, createModule, init } from './commands';
import { Output, projectVersions } from './workspace';

export const usage: string = `Usage:
  alado init [path] [--repo=<url>] [--modules=user,session] [--authentications=bearer]
                    [--access-controls=basic,admin] [--id=uuid|objectId|integer|string] [--no-install]
  alado create module <module> [--id=uuid|objectId|integer|string]
  alado create dto <name> <module> [--properties=name!,email!,age:integer,role:enum:admin/user]
  alado create auth <name>
  alado create access-control <name>

Options:
  --dry-run   list the files a command would write, write nothing
  --help      this help
  --version   the alado version

init writes a new project (package.json, tsconfig.json, eslint, prettier, husky, src/) in <path> or
the current folder, runs git init (with origin <url> for --repo) and npm install. The folder is new,
empty, or has only what npm install alado wrote: npm i alado && npx alado init. create commands work in the project of the current
folder and need a clean git work tree. Files are staged, never committed.

Property types: string number integer boolean email uuid objectId url date timestamp enum:a/b
array:<type>; "!" makes a property required (email!, age:integer!). Without a type, the name gives
one: email -> email, createdAt -> date, isActive -> boolean, otherwise string.`;

/** Runs one CLI command; the exit code. */
export function main(argv: string[], cwd: string, output: Output): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        repo: { type: 'string' },
        modules: { type: 'string' },
        authentications: { type: 'string' },
        'access-controls': { type: 'string' },
        properties: { type: 'string' },
        id: { type: 'string' },
        'no-install': { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    output.log(`${(error as Error).message}\n\n${usage}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    output.log(projectVersions().alado);
    return 0;
  }
  if (values.help || !positionals.length) {
    output.log(usage);
    return values.help ? 0 : 1;
  }
  const options: CommandOptions = {
    cwd,
    output,
    dryRun: values['dry-run'] === true,
    install: values['no-install'] !== true,
    repo: values.repo,
    modules: values.modules,
    authentications: values.authentications,
    accessControls: values['access-controls'],
    properties: values.properties,
    id: values.id,
  };
  const [
    command,
    what,
    ...rest
  ] = positionals;
  try {
    if (command === 'init') {
      init(what, options);
    } else if (command === 'create' && what === 'module') {
      createModule(rest[0], options);
    } else if (command === 'create' && what === 'dto') {
      createDto(rest[0], rest[1], options);
    } else if (command === 'create' && what === 'auth') {
      createAuth(rest[0], options);
    } else if (command === 'create' && what === 'access-control') {
      createAccessControl(rest[0], options);
    } else {
      output.log(`Unknown command: alado ${positionals.join(' ')}\n\n${usage}`);
      return 1;
    }
  } catch (error) {
    output.log(`Error: ${(error as Error).message}`);
    return 1;
  }
  return 0;
}
