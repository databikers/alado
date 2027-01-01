import { camelCase, kebabCase, packageTitle, pascalCase } from './names';

export type IdType = 'uuid' | 'objectId' | 'integer' | 'string';

export const idTypes: IdType[] = [
  'uuid',
  'objectId',
  'integer',
  'string',
];

export type ProjectVersions = {
  alado: string;
  devDependencies: Record<string, string>;
};

// the tooling of a generated project: the versions alado itself is built and checked with
export const toolPackages: string[] = [
  '@eslint/js',
  '@types/node',
  '@typescript-eslint/eslint-plugin',
  '@typescript-eslint/parser',
  'eslint',
  'husky',
  'prettier',
  'prettier-plugin-multiline-arrays',
  'tsc-alias',
  'typescript',
  'typescript-eslint',
];

const scripts: Record<string, string> = {
  build: 'rm -rf dist && tsc && tsc-alias && eslint src',
  start: 'node dist/main.js',
  eslint: 'eslint src',
  'check-format': 'prettier . --check',
  format: 'prettier . --write',
  // `npm ci --omit=dev` (production, Docker) runs it without husky installed: that must not fail.
  // `exit 0` and not `true`: npm runs scripts with cmd.exe on Windows
  prepare: 'husky || exit 0',
};

/**
 * The package.json of a project: a new one, or `existing` (the one `npm init` / `npm install alado`
 * wrote) with what the project needs added. What is there already is kept: the installed alado
 * version, other dependencies, scripts of the same name (listed in `kept`). `main` is set unless it
 * names a file that exists.
 */
export function packageJson(
  name: string,
  versions: ProjectVersions,
  repo: string | undefined,
  existing: Record<string, any> = {},
  mainExists: boolean = false,
): { content: string; kept: string[] } {
  const kept: string[] = [];
  const pkg: Record<string, any> = { ...existing };
  // a valid package name already (packageName)
  pkg.name ??= name;
  pkg.version ??= '1.0.0';
  if (!existing.name) {
    pkg.private ??= true;
  }
  if (!pkg.main || !mainExists) {
    pkg.main = 'dist/main.js';
  }
  pkg.scripts = { ...(existing.scripts ?? {}) };
  for (const [
    script,
    command,
  ] of Object.entries(scripts)) {
    if (pkg.scripts[script] !== undefined && pkg.scripts[script] !== command) {
      kept.push(`scripts.${script}`);
    } else {
      pkg.scripts[script] = command;
    }
  }
  pkg.dependencies = { ...(existing.dependencies ?? {}) };
  pkg.dependencies.alado ??= `^${versions.alado}`;
  pkg.devDependencies = { ...(existing.devDependencies ?? {}) };
  for (const [
    tool,
    version,
  ] of Object.entries(versions.devDependencies)) {
    if (pkg.devDependencies[tool] === undefined) {
      pkg.devDependencies[tool] = version;
    }
  }
  pkg.engines ??= { node: '>=22.0.0' };
  if (repo) {
    pkg.repository ??= { type: 'git', url: repo };
  }
  // npm's order: name and version first, dependencies after the scripts; other fields stay in between
  const order: string[] = [
    'name',
    'version',
    'private',
    'description',
    'main',
    'scripts',
  ];
  const tail: string[] = [
    'dependencies',
    'devDependencies',
    'engines',
    'repository',
  ];
  const ordered: Record<string, any> = {};
  for (const key of [
    ...order,
    ...Object.keys(pkg).filter((key: string) => !order.includes(key) && !tail.includes(key)),
    ...tail,
  ]) {
    if (pkg[key] !== undefined) {
      ordered[key] = pkg[key];
    }
  }
  return { content: `${JSON.stringify(ordered, null, 2)}\n`, kept };
}

export const tsconfigJson: string = `{
  "compilerOptions": {
    "lib": ["ES2022"],
    "module": "commonjs",
    "esModuleInterop": true,
    "target": "ES2022",
    "declaration": true,
    "noImplicitAny": true,
    "skipLibCheck": true,
    "moduleResolution": "node",
    "sourceMap": true,
    "emitDecoratorMetadata": true,
    "experimentalDecorators": true,
    "resolveJsonModule": true,
    "outDir": "dist",
    "baseUrl": ".",
    "paths": {
      "@/*": ["src/*"]
    }
  },
  "include": ["src/**/*"]
}
`;

export const eslintConfig: string = `import js from '@eslint/js';
import tsEslint from 'typescript-eslint';

export default [
  js.configs.recommended,

  ...tsEslint.configs.recommended,

  {
    files: ['**/*.ts'],
    ignores: [
      'dist/**',
      'node_modules/**',
    ],

    languageOptions: {
      parser: tsEslint.parser,
      parserOptions: {
        project: './tsconfig.json',
        ecmaVersion: 2020,
        sourceType: 'module',
      },
    },

    rules: {
      '@typescript-eslint/no-this-alias': 'off',
      '@typescript-eslint/no-constant-condition': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/ban-types': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-var-requires': 'off',
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-wrapper-object-types': 'off',
      '@/quotes': [
        'error',
        'single',
        {
          avoidEscape: true,
          allowTemplateLiterals: true,
        },
      ],
      '@typescript-eslint/no-inferrable-types': 'off',
      'no-useless-escape': 'off',
      'no-array-constructor': 'error',
      'no-empty': [
        'error',
        { allowEmptyCatch: false },
      ],
    },
  },
];
`;

export const prettierrc: string = `{
  "arrowParens": "always",
  "singleAttributePerLine": true,
  "singleQuote": true,
  "bracketSpacing": true,
  "trailingComma": "all",
  "printWidth": 120,
  "tabWidth": 2,
  "useTabs": false,
  "semi": true,
  "multilineArraysWrapThreshold": 1,
  "plugins": [
    "prettier-plugin-multiline-arrays"
  ]
}
`;

export const prettierignore: string = `dist
node_modules
package-lock.json
`;

export const editorconfig: string = `# Editor configuration, see http://editorconfig.org
root = true

[*]
charset = utf-8
end_of_line = lf
indent_size = 2
indent_style = space
insert_final_newline = true
trim_trailing_whitespace = true
max_line_length = 120

[*.md]
trim_trailing_whitespace = false
`;

export const gitignore: string = `# Editors:
.idea
*.iml

# Vendor:
node_modules

# Optional npm cache directory
.npm

# Logs:
logs
*.log

# Environment:
.env

# dist
dist

# coverage
coverage
`;

// formats the staged files and stages the result, as in alado itself
export const huskyPreCommit: string = `prettier $(git diff --cached --name-only --diff-filter=ACMR | sed 's| |\\\\ |g') --write --ignore-unknown
git add $(git diff --cached --name-only --diff-filter=ACMR | sed 's| |\\\\ |g')
`;

export function mainSource(): string {
  return `import { initializeApplication } from 'alado';

import { serverOptions } from '@/config';
import { controllers } from '@/modules';

const app = initializeApplication({ serverOptions, controllers });

app.start((error?: Error) => {
  if (error) {
    console.error('Cannot start', error);
    process.exit(1);
  }
  console.log(\`Listening on port \${serverOptions.port}, API docs at /docs\`);
});
`;
}

export function serverOptionsSource(name: string): string {
  return `import { AladoServerOptions } from 'alado';

export const serverOptions: AladoServerOptions = {
  port: Number(process.env.PORT ?? 3000),
  openApiDoc: {
    enable: true,
    route: '/docs',
    info: {
      title: '${packageTitle(name).replace(/'/g, "\\'")} API',
      description: '',
      version: '1.0.0',
    },
  },
};
`;
}

/** An index.ts that re-exports the given files ("./user.auth"), in order. */
export function barrel(files: string[]): string {
  return files.length ? `${files.map((file: string) => `export * from '${file}';`).join('\n')}\n` : 'export {};\n';
}

// the header an auth strategy reads, by its name
function authInput(name: string): string {
  return name === 'api-key' ? 'headers.x-api-key' : 'headers.authorization';
}

export function authSource(name: string): string {
  return `import { RequestAuthentication } from 'alado';

/**
 * The ${kebabCase(name)} authentication. The handler gets the value of \`inputProperty\` and returns what the
 * request is authenticated as (written to \`req.\${outputProperty}\`); null or undefined refuses the request
 * with \`error\`. Until it is implemented, every request is refused.
 */
export const ${camelCase(name)}Auth: RequestAuthentication = {
  inputProperty: '${authInput(name)}',
  outputProperty: 'auth.user',
  handler: async (credential: string) => {
    return undefined;
  },
  error: { statusCode: 401, message: 'Unauthorized' },
};
`;
}

export function accessControlSource(name: string): string {
  return `import { AccessControlConfig } from 'alado';

/**
 * The ${kebabCase(name)} access control. \`accessControlHandler\` gets the value of \`inputProperty\` (the
 * authenticated user) and allows the request by returning true. Until it is implemented, every request
 * is refused with \`statusCode\` and \`message\`.
 */
export const ${camelCase(name)}AccessControl: AccessControlConfig<unknown> = {
  inputProperty: 'auth.user',
  accessControlHandler: async (user: unknown) => {
    return false;
  },
  statusCode: 403,
  message: 'Forbidden',
};
`;
}

function idChain(idType: IdType): { chain: string; type: string; example: string } {
  switch (idType) {
    case 'objectId':
      return { chain: 'validate.string().objectId()', type: 'string', example: "'6566f2a1c7d4a8b9e0f1a2b3'" };
    case 'integer':
      return { chain: 'validate.number().integer().positive()', type: 'number', example: '1' };
    case 'string':
      return { chain: 'validate.string().min(1)', type: 'string', example: "'1'" };
    default:
      return { chain: 'validate.string().uuid()', type: 'string', example: "'7ef5ed25-53b1-432f-96ec-8e35d830eb9c'" };
  }
}

/** The path DTO of a module's routes with an id (/user/:id). */
export function idDtoSource(module: string, idType: IdType): string {
  const id = idChain(idType);
  return `import { validate, validateProperty } from 'alado';

export class ${pascalCase(module)}IdDto {
  @validateProperty({
    handler: ${id.chain}.required().build(),
    error: { statusCode: 400, message: 'Invalid id' },
  })
  id: ${id.type} = ${id.example};
}
`;
}

type Route = { decorator: string; path: string; method: string; status: number; title: string; withId: boolean };

function routes(module: string): Route[] {
  const base: string = `/${kebabCase(module)}`;
  const item: string = `${base}/:id`;
  return [
    { decorator: 'get', path: base, method: 'list', status: 200, title: 'List', withId: false },
    { decorator: 'get', path: item, method: 'getById', status: 200, title: 'Get by id', withId: true },
    { decorator: 'query', path: item, method: 'query', status: 200, title: 'Query', withId: true },
    { decorator: 'post', path: base, method: 'create', status: 201, title: 'Create', withId: false },
    { decorator: 'put', path: item, method: 'replace', status: 200, title: 'Replace', withId: true },
    { decorator: 'patch', path: item, method: 'update', status: 200, title: 'Update', withId: true },
    { decorator: 'del', path: item, method: 'remove', status: 204, title: 'Delete', withId: true },
  ];
}

/**
 * A module's controller: every route answers 501 until it is implemented. Add a body DTO
 * (\`alado create dto\`) to \`@defineRequest\` of the routes that read one, and to their \`TypedRequest\`.
 */
export function controllerSource(module: string): string {
  const pascal: string = pascalCase(module);
  const tag: string = pascal;
  const methods: string = routes(module)
    .map((route: Route) => {
      const response: string =
        route.status === 204
          ? `  @defineResponse({ statusCode: 204, title: '${route.title}' })`
          : `  @defineResponse({ statusCode: ${route.status}, title: '${route.title}', headers: { 'Content-Type': 'application/json' }, body: ${route.method === 'list' ? '[{}]' : '{}'} })`;
      const request: string = route.withId ? `\n  @defineRequest({ path: ${pascal}IdDto })` : '';
      return `  @${route.decorator}('${route.path}', { tags: ['${tag}'], title: '${route.title}' })
${response}${request}
  async ${route.method}(req: ${route.withId ? `TypedRequest<{ path: ${pascal}IdDto }>` : 'Request'}): Promise<Response<unknown>> {
    throw new HttpError(501, 'Not implemented');
  }`;
    })
    .join('\n\n');
  return `import {
  HttpError,
  Request,
  Response,
  TypedRequest,
  defineRequest,
  defineResponse,
  del,
  get,
  patch,
  post,
  put,
  query,
} from 'alado';

import { ${pascal}IdDto } from './dto';

export class ${pascal}Controller {
${methods}
}
`;
}

export function moduleIndexSource(module: string): string {
  return `export * from './${kebabCase(module)}.controller';
export * from './dto';
`;
}

/** src/modules/index.ts: written by the CLI from the module folders, so main.ts never changes. */
export function modulesIndexSource(modules: string[]): string {
  const sorted: string[] = [...modules].sort();
  const imports: string = sorted
    .map((module: string) => `import { ${pascalCase(module)}Controller } from './${module}';`)
    .join('\n');
  // the controllers by name, not `export *`: two modules may have a DTO of the same name (create/user and
  // create/order), and TypeScript refuses such a file. DTOs are imported from their module ('@/modules/user')
  const exports: string = sorted.length
    ? `export { ${sorted.map((module: string) => `${pascalCase(module)}Controller`).join(', ')} };`
    : '';
  const list: string = sorted.map((module: string) => `  ${pascalCase(module)}Controller,`).join('\n');
  return `// Written by \`alado create module\` from the module folders: changes here are replaced.
import { InitializeApplicationOptions } from 'alado';
${imports ? `\n${imports}\n` : ''}${exports ? `\n${exports}\n` : ''}
// typed, so the list compiles while it is empty (alado init without --modules)
export const controllers: InitializeApplicationOptions['controllers'] = [${list ? `\n${list}\n` : ''}];
`;
}
