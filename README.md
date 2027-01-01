# Alado [alado.tech](https://alado.tech/)

> A fast, lightweight Node.js HTTP framework with built-in routing, validation, authentication, file uploads, and automatic OpenAPI 3.2 documentation. Its only runtime dependency is `swagger-ui-dist`, for the docs UI.

[![npm](https://img.shields.io/npm/v/alado)](https://www.npmjs.com/package/alado)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

---

## Table of Contents

- [Why Alado](#why-alado)
- [Installation](#installation)
- [CLI](#cli)
- [Quick Start](#quick-start)
- [Project Structure](#project-structure)
- [Application Setup](#application-setup)
- [Controllers](#controllers)
  - [controller](#controller)
  - [HTTP Method Decorators](#http-method-decorators)
  - [defineRequest](#definerequest)
  - [Typed requests](#typed-requests)
  - [defineResponse](#defineresponse)
  - [withAuth](#withauth)
  - [accessControl](#accesscontrol)
- [DTOs](#dtos)
  - [validateProperty](#validateproperty)
  - [validation](#validation)
  - [documentProperty](#documentproperty)
  - [transformProperty](#transformproperty)
  - [fileUploadProperty](#fileuploadproperty)
- [Authentication](#authentication)
- [XML Body](#xml-request-body)
- [Access Control](#access-control)
- [File Uploads](#file-uploads)
- [Hooks](#hooks)
- [Rate Limiting](#rate-limiting)
- [Event Streams](#event-streams)
- [Compression](#compression)
- [OpenAPI / Swagger](#openapi--swagger)
- [API Reference](#api-reference)

---

## Why Alado

Alado sits in a unique position — it has the **simplicity of Express**, the **performance focus of Fastify**, and the **decorator-based structure of NestJS**, but with **a single runtime dependency** (`swagger-ui-dist`) and a much smaller surface area.

---

### Feature Comparison

| Feature                     | Alado      | Express               | Fastify      | NestJS      |
| --------------------------- | ---------- | --------------------- | ------------ | ----------- |
| Single runtime dependency   | ✅         | ❌                    | ❌           | ❌          |
| Decorator-based routing     | ✅         | ❌                    | ❌           | ✅          |
| Built-in request validation | ✅         | ❌                    | ✅ (schemas) | ✅ (pipes)  |
| Built-in auth pipeline      | ✅         | ❌                    | ✅ (plugin)  | ✅ (guards) |
| Built-in access control     | ✅         | ❌                    | ❌           | ✅ (guards) |
| Auto OpenAPI 3.2 docs       | ✅         | ❌                    | ✅ (plugin)  | ✅ (plugin) |
| Built-in file upload        | ✅         | ❌                    | ❌           | ❌          |
| Built-in body parsing       | ✅         | ❌ (body-parser)      | ✅           | ✅          |
| Built-in CORS               | ✅         | ❌ (cors)             | ✅           | ✅          |
| TypeScript-first            | ✅         | ⚠️ types via `@types` | ✅           | ✅          |
| Learning curve              | 🟢 Low     | 🟢 Low                | 🟡 Medium    | 🔴 High     |
| Boilerplate                 | 🟢 Minimal | 🟡 Medium             | 🟡 Medium    | 🔴 Heavy    |
| Ecosystem / plugins         | 🟡 Small   | 🟢 Massive            | 🟢 Large     | 🟢 Large    |

---

## Installation

```bash
npm install alado
```

---

## CLI

`npx alado` (3.10.0) creates a project and adds modules, DTOs, auth strategies and access controls to it.

```bash
mkdir my-api && cd my-api && npm install alado && npx alado init   # in the current folder
npx alado init my-api --repo=git@github.com:me/my-api.git \
  --modules=user,session --authentications=bearer --access-controls=basic,admin
npx alado create module order --id=objectId
npx alado create dto CreateUser user --properties=name!,email!,age:integer,role:enum:admin/user,createdAt
npx alado create auth api-key
npx alado create access-control owner
```

| Command                        | Writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init [path]`                  | A new project in `path` or the current folder, which is new, empty, or has only what `npm install alado` wrote (its `package.json` is kept and completed: the installed alado, other dependencies and scripts of the same name stay): `package.json` (alado and the TypeScript, ESLint, Prettier and husky versions alado itself uses), `tsconfig.json` (`experimentalDecorators`, `@/*` alias), `eslint.config.mjs`, `.prettierrc`, `.editorconfig`, `.gitignore`, a husky pre-commit hook that formats staged files, and `src/` laid out as in [Project Structure](#project-structure). Then `git init` (with `origin` for `--repo`) and `npm install` (`--no-install` to skip); when the install fails, the project is still written and staged and `init` exits with `1` |
| `create module <module>`       | `src/modules/<module>/` with its controller and `dto/<module>-id.dto.ts`; `src/modules/index.ts` lists every module's controller and is rewritten each time, so `main.ts` never changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `create dto <name> <module>`   | `src/modules/<module>/dto/<name>.dto.ts`, added to `dto/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `create auth <name>`           | `src/auth/<name>.auth.ts`, a `RequestAuthentication` (`headers.x-api-key` for `api-key`, `headers.authorization` otherwise)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `create access-control <name>` | `src/access-control/<name>.access-control.ts`, an `AccessControlConfig` on `auth.user`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

`--modules`, `--authentications` and `--access-controls` of `init` run the same generators. `--dry-run` lists the files a command would write and writes nothing.

> **The CLI stages what it writes and commits nothing.** `create` commands refuse a work tree with uncommitted changes, so that what is staged afterwards is the command's own work: commit or stash your changes (`git stash push --include-untracked`), run the command again, review the staged files, commit, then `git stash pop`. A file that exists is never overwritten (only the `index.ts` files the CLI writes from a folder are updated; lines you added to those of `auth/`, `access-control/` and `dto/` stay).

What is generated does nothing until you implement it:

- A module's controller has `GET /<module>`, `GET /<module>/:id`, `QUERY /<module>/:id`, `POST /<module>`, `PUT /<module>/:id`, `PATCH /<module>/:id` and `DELETE /<module>/:id`; each answers `501 Not implemented`. The `:id` routes take the module's id DTO (`--id=uuid`, the default, `objectId`, `integer` or `string`). Add a body DTO to `@defineRequest` of the routes that read one.
- An auth strategy's handler returns `undefined`, so every request gets its `401`; an access control's handler returns `false`, so every request gets its `403`.

DTO properties are `name`, `name:type`, with `!` for a required one (`email!`, `age:integer!`). A name is kept as you give it (`user_name`, `userID`, `_id`); only one that is no TypeScript identifier becomes camel case (`user-name`):

| Type                               | Validator                                                                                                                                         | Initial value              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `string`                           | `validate.string()`                                                                                                                               | `''`                       |
| `number`, `integer`                | `validate.number()`, `.integer()`                                                                                                                 | `0`                        |
| `boolean`                          | `validate.boolean()`                                                                                                                              | `false`                    |
| `email`, `uuid`, `objectId`, `url` | `validate.string().email()`, `.uuid()`, `.objectId()`, `.url()`                                                                                   | an example value           |
| `date`                             | an ISO 8601 date-time string that exists (`2026-11-26T05:46:00.000Z`, as `toISOString()` and MongoDB write it), documented as `format: date-time` | `new Date().toISOString()` |
| `timestamp`                        | `validate.number().integer().positive()` (milliseconds)                                                                                           | `Date.now()`               |
| `enum:a/b`                         | `validate.string().enum('a', 'b')`                                                                                                                | the first value            |
| `array:<type>`                     | `validate.array().items(...)`                                                                                                                     | `[]`                       |

Without a type, the name gives one: `email` an email, `createdAt` / `birthDate` a date, `timestamp` a timestamp, `isActive` a boolean, `homepageUrl` a url, any other a string; the CLI prints the types it chose. The validators also give the OpenAPI schema of each property.

## Quick Start

A minimal API in under 30 lines:

```ts
// src/modules/user/user.controller.ts
import { post, defineRequest, defineResponse } from 'alado';
import { CredentialsDto } from './dto/credentials.dto';

export class UserController {
  @post('/user', { tags: ['User'] })
  @defineResponse({
    statusCode: 201,
    title: 'Created',
    headers: { 'Content-Type': 'application/json' },
    body: { id: '123', email: 'user@example.com' },
  })
  @defineRequest({ body: CredentialsDto })
  async create(req) {
    const user = { id: '123', ...req.body };
    return {
      statusCode: 201,
      headers: { 'Content-Type': 'application/json' },
      body: user,
    };
  }
}
```

```ts
// src/main.ts
import { initializeApplication } from 'alado';
import { UserController } from './modules/user/user.controller';

const app = initializeApplication({
  serverOptions: { port: 3000 },
  controllers: [UserController],
});

app.start(() => console.log('Running on http://localhost:3000'));
```

---

## Example API: https://github.com/databikers/alado-decorators-api-example

## Project Structure

Possible layout for a decorator-based Alado project:

```
src/
├── main.ts                     # App entry point
├── config/
│   └── server.options.ts       # AladoServerOptions
├── auth/
│   └── bearer.auth.ts          # RequestAuthentication config
├── access-control/
│   └── access-control.ts       # AccessControl decorator & types
└── modules/
    └── user/
        ├── index.ts
        ├── user.controller.ts
        └── dto/
            ├── credentials.dto.ts
            ├── user.dto.ts
            ├── user-files.dto.ts
            └── id.dto.ts
```

---

## Application Setup

### `initializeApplication`

```ts
import { initializeApplication } from 'alado';
import { UserController } from '@user';

const app = initializeApplication({
  serverOptions: {
    port: 3000,
    appId: 'my-api', // optional — used to scope multi-app setups
    logger: {
      log: console.log,
      error: console.error,
    },
  },
  controllers: [UserController],
});

app.start((error) => (error ? console.error('Cannot start', error) : console.log('Started')));
app.stop(() => console.log('Stopped'));
```

The `start()` callback is called once: without an argument when the server listens, with the error when it cannot (`EADDRINUSE`, `EACCES`). Without a callback such an error is emitted by the returned `http.Server`. The `stop()` callback is always called, also when the server was not listening. Requests that are still running when `stop()` is called are answered first, with `Connection: close`: their connections are not kept alive, so `stop()` returns as soon as the last of them is answered (before 3.11.1 it waited for `keepAliveTimeout` after each of them, 5 seconds by default and as long as the value set for a load balancer).

**What does not end by itself is cut off after `stopTimeoutMs`** (default 60 seconds, or `handlerTimeoutMs` when that is longer): an open event stream, a download nobody reads, an upgraded connection. Their connections are closed, that is logged, and the `stop()` callback runs. Set it below the time your process manager gives the process, or the process is killed before the callback can close the database: PM2 waits 1.6 s (`kill_timeout`), `docker stop` 10 s, Kubernetes 30 s (`terminationGracePeriodSeconds`).

```ts
const app = initializeApplication({
  serverOptions: { port: 3000, stopTimeoutMs: 8_000 },
  controllers: [UserController],
});

process.once('SIGTERM', () => app.stop(() => process.exit(0))); // PM2 sends SIGINT
```

### Passing options to controller constructors

```ts
initializeApplication({
  serverOptions: { port: 3000 },
  controllers: [
    {
      controller: UserController,
      options: [{ service: UserService }], // passed to new UserController(...)
    },
  ],
});
```

### HTTPS

```ts
import { readFileSync } from 'fs';

const app = initializeApplication({
  serverOptions: {
    port: 443,
    ssl: {
      cert: readFileSync('/path/to/cert.pem'),
      key: readFileSync('/path/to/key.pem'),
    },
  },
  controllers: [UserController],
});
```

---

## Controllers

Controllers are plain TypeScript classes decorated with HTTP method decorators.

### `controller`

Puts one path in front of every route of a class, with the authentication and the tags they share (3.19.0):

```ts
import { controller, get, post, withAuth } from 'alado';

@controller('/v1/users', { auth: bearerAuth, tags: ['users'] })
export class UserController {
  @get('/') // GET /v1/users
  async list() {}

  @get('/:id', { tags: ['profile'] }) // GET /v1/users/:id, tags: users, profile
  async get() {}

  @post('/')
  @withAuth(adminAuth) // in place of bearerAuth
  async create() {}

  @get('/count')
  @withAuth(false) // open to everyone
  async count() {}
}
```

- **`auth`** is written as in a context: one strategy, `[a, b]` for either of them, `[[a, b]]` for both. It holds for every route without a `@withAuth` of its own.
- The prefix may have parameters (`/orgs/:orgId/users`): declare them in the path DTO of each route, as any other.
- **A class that extends another** answers the routes it inherits under its own path. What its `@controller` leaves out (`auth`, `tags`) comes from the parent's, so a subclass cannot lose the authentication by accident.
- The class has to be loaded before `initializeApplication()` of its `appId`; later, its routes would be registered without the prefix and the authentication, so it throws.
- `@controller` is optional. Without it, each route has its full path, as before.

### HTTP Method Decorators

```ts
import { get, query, post, put, patch, del, head } from 'alado';
```

| Decorator                | Method |
| ------------------------ | ------ |
| `@get(path, options?)`   | GET    |
| `@query(path, options?)` | QUERY  |
| `@post(path, options?)`  | POST   |
| `@put(path, options?)`   | PUT    |
| `@patch(path, options?)` | PATCH  |
| `@del(path, options?)`   | DELETE |
| `@head(path, options?)`  | HEAD   |

Routes are registered in declaration order. Registering a second route with the same method and path (also when only the parameter names differ, e.g. `/users/:id` and `/users/:userId`) throws an `AladoConfigurationError` with `code: 'ROUTE_ALREADY_REGISTERED'` at startup, since the second one could never be reached.

One handler can serve several routes: `@post('/a')` and `@post('/b/c')` on the same method register two routes, each with the method's `@withAuth`, `@accessControl`, `@defineRequest` and `@defineResponse`. Each of those four is applied once per method: a second `@withAuth` or `@accessControl` on the same method would replace the first one's checks, so it throws an `AladoConfigurationError` with `code: 'DECORATOR_REPEATED'` at startup. Pass every strategy to one `@withAuth` and every rule to one `@accessControl`. A subclass that overrides a method can decorate it again.

There are no wildcard routes: a path segment that starts or ends with `*` (`/files/*`) throws an `AladoConfigurationError` with `code: 'WILDCARD_PATH'` at startup. Declare a parameter per segment (`/files/:folder/:name`), take the path as a query parameter (`/files?path=a/b.txt`), or leave static files to nginx.

> **Path parameters need a path DTO.** `req.path` holds only the parameters declared with `@defineRequest({ path: ... })`: on a route such as `/orders/:id` without one, `req.path` is `{}` and `req.path.id` is `undefined`, like any other undeclared request field. Declare each parameter the handler reads, with its validator.

The request body is read for `POST`, `PUT`, `PATCH` and `QUERY` only: RFC 9110 gives a `GET`, `HEAD`, `DELETE` or `OPTIONS` body no meaning. A route of those methods that declares `body` or `files` fields, or reads `body.*`, `rawBody` or `files.*` in `@withAuth` or `@accessControl`, throws an `AladoConfigurationError` with `code: 'BODY_NOT_ALLOWED'` at startup instead of refusing every request.

Keys named `__proto__`, `constructor`, `prototype`, `__defineGetter__` and `__defineSetter__` are removed from JSON bodies (at any depth), form fields (urlencoded and multipart), query strings and XML elements and attributes: they could reach the prototype of the object they are copied into. A list key such as `__defineGetter__[]` is removed too. A field with one of those names never reaches a validator or the handler. A UTF-8 byte order mark at the start of a text body is skipped for parsing (`rawBody` keeps it).

A path parameter (`:id`) runs to the end of its path segment and its name is made of letters, digits, `_` and `-`. A route whose parameter name contains anything else (`/files/:name.json` would declare a parameter called `name.json`, matching `report.xml` too), or that declares one name twice (`/orgs/:id/users/:id`), throws an `AladoConfigurationError` with `code: 'INVALID_PATH_PARAMETER'` at startup.

Every declared request field needs a validator: a DTO property with `@documentProperty` or `@transformProperty` but no `@validateProperty` (or a `PropertyDefinition` without `validation`) stops the application at startup with an error naming the field, such as `Request field body.reason has no validator`.

Each of `@validateProperty`, `@transformProperty` and `@documentProperty` is applied at most once per DTO property, and `@fileUploadProperty` is not combined with them (it defines a file, they define a field): a second one would replace the first one's setting, so two `@validateProperty` on one property would silently keep only one of the checks. Either case throws an `AladoConfigurationError` with `code: 'DECORATOR_REPEATED'` at startup; combine the checks in one validator, for example `validate.string().email().required().build()`. A subclass may decorate an inherited property again: its definition replaces the parent's.

Header names are case-insensitive: a request header declared as `X-Api-Key` (in a request DTO, or as `headers.X-Api-Key` in `RequestAuthentication.inputProperty` or an access-control rule) matches the header whatever case the client sends, and the OpenAPI document keeps the declared spelling. Declaring the same header twice in different cases throws an `AladoConfigurationError` with `code: 'HEADER_DECLARED_TWICE'`.

A `HEAD` request to a path that has a `GET` route but no `HEAD` route runs the `GET` handler and sends its status and headers (including `Content-Length`) without the body; a stream body is closed without being read. `HEAD` is listed in `Allow` wherever `GET` is. Declare a `HEAD` route to answer it differently.

Absolute-form request targets (`GET http://example.com/items?x=1 HTTP/1.1`, sent by some proxies and older clients, RFC 9112 §3.2.2) are routed like `/items?x=1`; `request.url` holds the path and query only.

**Options:**

```ts
type HttpDecoratorOptions = {
  appId?: string;
  title?: string;
  description?: string;
  isHidden?: boolean | undefined;
  disable?: boolean; // true: the route is not registered (3.11.0, see below)
  tags?: string[];
  rawBody?: boolean; // read the body without body/files fields (see below)
  maxBodySizeBytes?: number; // this route's body limit, instead of the server's (see below)
};
```

A route reads the request body only when it declares something that needs it: `body` or `files` fields, `body.*` / `rawBody` / `files.*` in `@withAuth` or `@accessControl`, `allowUnknownFields`, or `rawBody: true`. Otherwise the body is neither read nor parsed (`req.body` is `{}`, `req.rawBody` is unset): a webhook that checks a signature over `req.rawBody` without a body DTO needs `rawBody: true`. A body nobody reads (also on a 404 or 405) is left to Node to discard when it is within `maxBodySizeBytes`, so the connection is kept; a larger or chunked one closes the connection after the response instead of being read.

`disable: true` switches a route off without removing its code: it is not registered at all, so it has no handler, no auth or access checks and no place in the OpenAPI document, and a request gets what an undeclared route gets (`404`, or `405` when another method is served on that path). Its path is free for another route. The decorators of the method are still checked as usual (one `@defineRequest`, the HTTP decorator above the others). Compare `isHidden: true`, which keeps the route working and only leaves it out of the docs.

```ts
@post('/users/import', { tags: ['User'], disable: process.env.IMPORT_ENABLED !== 'true' })
```

`maxBodySizeBytes` sets the body limit of one route, in place of the server's `maxBodySizeBytes` (`0` removes it). Raise it on the upload route alone rather than for the whole server: every other route keeps the small default, so a client cannot make a JSON endpoint buffer the size allowed for uploads. Multipart bodies are held in memory while they are parsed, so the memory an upload route can take is about its limit times the uploads running at once. A body nobody reads is still measured against the server's limit (see above).

**Example:**

```ts
@get('/users', { tags: ['User'], title: 'List users' })
async list(req: Request) {
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: [],
  };
}
```

---

### `defineRequest`

Declares and validates the incoming request shape.

```ts
@defineRequest({
  headers: AnyClass,
  query:   AnyClass,
  path:    AnyClass,
  body:    AnyClass,
  files:   AnyClass,
  auth:    AnyClass,
})
```

Each value is a DTO class whose properties carry `@validateProperty`, `@documentProperty`, etc. `body` can also be `String` or `Buffer`: see [Typed requests](#typed-requests).

**Example:**

```ts
@post('/user', { tags: ['User'] })
@defineRequest({ body: CredentialsDto })
async create(req: TypedRequest<{ body: CredentialsDto }>) {
  console.log(req.body.email); // string, validated
}
```

---

### Typed requests

`TypedRequest` gives the handler the types of what `@defineRequest` declares (3.14.0). Name the same classes:

```ts
import { patch, defineRequest, TypedRequest } from 'alado';

@patch('/user/:id')
@withAuth(bearerAuth)
@defineRequest({ path: IdDto, body: UserDto })
async update(req: TypedRequest<{ path: IdDto; body: UserDto; auth: { user: User } }>) {
  req.path.id;      // number, as IdDto says
  req.body.email;   // string
  req.body.emial;   // does not compile
  req.auth.user.id; // string
}
```

**The two are compared when you compile:** a handler that reads a part `@defineRequest` does not declare, or declares with another class, is an error that names the part. `auth` and `state` are not compared: they are what your auth handlers and hooks put there. `Request` is unchanged, and handlers that use it compile as before.

The body, by what the client sends:

| Body                               | `@defineRequest`                     | `TypedRequest`                       | `req.body`                                                                    |
| ---------------------------------- | ------------------------------------ | ------------------------------------ | ----------------------------------------------------------------------------- |
| JSON, urlencoded form              | `{ body: UserDto }`                  | `{ body: UserDto }`                  | The declared fields                                                           |
| XML                                | `{ body: PaymentDto }`               | `{ body: PaymentDto }`               | The declared fields; type elements with `XmlElement` and `XmlText`, see below |
| Multipart form                     | `{ body: UserDto, files: FilesDto }` | `{ body: UserDto; files: FilesDto }` | The text fields; each file is an `UploadedFile` in `req.files`                |
| Text (plain, CSV, GraphQL, NDJSON) | `{ body: String }`                   | `{ body: string }`                   | The text as it was sent                                                       |
| Binary, or a signed webhook        | `{ body: Buffer }`                   | `{ body: Buffer }`                   | The exact bytes                                                               |

- **`body: String`** takes any text type, JSON, XML and urlencoded included, and parses none of them. Without a body it is `''`. A binary or multipart body gets `415`. An NDJSON or other type alado does not know is text.
- **`body: Buffer`** takes any type, and nothing is decoded: a signature computed over the bytes matches. Without a body it is an empty `Buffer`.
- Neither has fields, so a route that combines one with `files`, or reads `body.token` in `@withAuth` or `@accessControl`, throws an `AladoConfigurationError` with `code: 'WHOLE_BODY'` at startup.
- **Optional fields:** mark them in the DTO (`nick?: string`). A validator without `.required()` lets a request without the field through, and TypeScript cannot see that.
- **Converted fields:** give the type the handler gets, after `@transformProperty` and the conversion of numbers in `path`, `query`, `headers` and forms. In XML every value is text.
- **Headers** are read in lower case: a DTO field `'X-Page-Size'` is `req.headers['x-page-size']`.
- **Files:** the type written in the DTO does not matter, except that a list (`docs!: UploadedFile[]`) gives `UploadedFile | UploadedFile[]`, for `parsing.repeatedFiles: 'array'`.

XML elements get keys from the parser (`@attrs`, `#text`, `@ns`), and a child sent once is not a list:

```ts
import { XmlElement, XmlText } from 'alado';

// <payment id="7"><amount currency="USD">100</amount><item>a</item><item>b</item></payment>
export class PaymentDto {
  @validateProperty({ handler: isPayment, error: { statusCode: 400, message: 'Invalid payment' } })
  payment!: XmlElement<
    { amount: XmlText<{ currency: string }>; item: string | string[] }, // children
    { id: string } // attributes
  >;
}
```

---

### `defineResponse`

Documents the response for OpenAPI output and, when `body` is a DTO class, sends only the fields the class declares.

It is optional: a route without it works the same and is documented with a `default` response, "Not documented", next to the errors alado knows. What it declares is checked at startup.

```ts
@defineResponse({
  statusCode: 201,
  title: 'Created',
  entity: 'User',
  description: 'User was created successfully',
  headers: { 'Content-Type': 'application/json' },
  body: UserDto,          // or [UserDto] for a list, or an example object
})
```

**A DTO class filters what is sent; an example object only documents it.** With `body: UserDto`, a field the class does not declare (a `passwordHash` read from the database along with the rest) never reaches the client:

```ts
// the body of POST /users
export class CreateUserDto {
  @validateProperty({
    handler: validate.string().email().required().build(),
    error: { statusCode: 400, message: 'Invalid email' },
  })
  email!: string;

  @validateProperty({
    handler: validate.string().min(8).required().build(),
    error: { statusCode: 400, message: 'Invalid password' },
  })
  @documentProperty({ schema: { writeOnly: true } }) // accepted in a request, never sent
  password!: string;
}

// what is sent back: email and id
export class UserDto extends CreateUserDto {
  @documentProperty({ schema: { type: 'string' } })
  id!: string;
}
```

- **Declared** is a field with `@documentProperty` or `@validateProperty`, inherited ones included. Values are not validated or converted, only chosen. A class that declares no field stops the application at startup.
- **Nested objects and lists** are filtered where their schema names the properties: `validate.object().shape({...})`, `validate.array().items(...)`, or `properties` / `items` in `@documentProperty`. Without them (`{ type: 'object' }`), or with `additionalProperties` / `{ allowUnknownKeys: true }`, the nested value is sent whole.
- **When:** on the declared status, and on every `2xx` when a `2xx` is declared. Other answers (`404 { message }`) are sent as they are, and so are strings, bytes and streams.
- **Objects with `toJSON()`** (Mongoose documents) are filtered by what it returns.
- **`beforeSend` hooks** run after the filter: they see the filtered body, and what they add is sent.

The body schema is published under `components.schemas` with the name in `entity`; routes that name the same entity share one schema; one that describes a different body under the same name gets a suffix (`User_2`). Without `entity`, the schema is named after the route (`POST /users` answering 201 gives `PostUsers201`, `GET /users/:id` gives `GetUsersById200`), so two routes never overwrite each other's schema; routes whose names come out the same (`/user-list` and `/user_list`) get a suffix (`GetUserList200_2`). Characters OpenAPI does not allow in a component name are replaced in `entity` (`'User Profile'` → `User_Profile`). `description` falls back to `title`, then to `"<status> response"` (OpenAPI requires one). In the `body` example, an array is documented by its first item, `null` as any value, a `Date` as a date-time string, and nested objects by their properties; an object that has schema keywords only and names a schema type (`{ type: 'string', format: 'uuid' }`) is taken as a schema written by hand. A 204 or 304 response is documented without content, and an object body without a `Content-Type` as `application/json`, the type it is sent with.

In request bodies, fields declared with `required: true` are listed in the schema's `required` and the request body is marked required. `@withAuth` adds an `apiKey` security scheme for each strategy that reads a header or a query parameter (an optional one, `required: false`, is documented as optional); a credential read from the body or the path is documented by that field only, since OpenAPI has no security scheme for it. Several strategies are documented with the same meaning as in `@withAuth`: every alternative is one entry of the operation's `security`, and the strategies of a group share one entry (see [Several strategies](#several-strategies)).

---

### `withAuth`

Attaches an authentication pipeline to a route.

```ts
@patch('/user/:id', { tags: ['User'] })
@withAuth(bearerAuth)
@defineRequest({ path: Id, body: UserDto })
async update(req: Request) {
  console.log(req.auth.user); // injected by the auth handler
}
```

Several strategies can be given: `@withAuth(bearerAuth, apiKeyAuth)` accepts either, `@withAuth([apiKeyAuth, bearerAuth])` needs both. See [Authentication](#authentication) for full config details and [Several strategies](#several-strategies).

`@withAuth(false)` leaves a route open whose [`@controller`](#controller) has authentication.

---

### `accessControl`

Attaches an access control pipeline to a route.

```ts
@patch('/user/:id', { tags: ['User'] })
@accessControl([
  {
    inputProperty: 'auth.user.id',
    transformInputProperty: async (v: unknown) => v.toString(),
    compareWithProperty: 'path.id',
    statusCode: 403,
    message: 'Access Denied',
  },
])
@withAuth(bearerAuth)
@defineRequest({ path: Id, body: UserDto })
async update(req: Request) {
  console.log(req.auth.user); // injected by the auth handler
}
```

Several rules can be given the same way as auth strategies: `@accessControl([isMember, isOwner])` needs both, `@accessControl(isAdmin, isEditor)` either. See [Access Control](#accesscontrol) for full config details and [Multiple Rules](#multiple-rules).

---

### Cancellation

`req.signal` is an `AbortSignal` that fires when the client closes the connection before it has its answer, and when `handlerTimeoutMs` is over. Pass it on, and the work stops with the request:

```ts
@get('/report')
@defineRequest({ query: ReportDto })
async report(req: TypedRequest<{ query: ReportDto }>) {
  const res = await fetch(`https://api.example.com/rows?year=${req.query.year}`, { signal: req.signal });
  return { statusCode: 200, body: await res.json() };
}
```

For a driver that takes no signal, call `req.signal.throwIfAborted()` between its steps.

- `req.signal.reason` tells the two apart: its `name` is `AbortError` (the client left) or `TimeoutError`.
- Let the error through: alado knows a cancelled handler from a failed one and logs it with `verbose` only, as `499`.
- Once the answer is sent, the signal stays quiet, so work you leave running after it is not cancelled.
- `req.signal` costs nothing until it is read. A copy made with `{ ...req }` does not have it.

### Errors

Throw an `HttpError`, or a plain `{ statusCode, message }` object, to answer with that status and message:

```ts
import { HttpError } from 'alado';

@get('/orders/:id')
@defineRequest({ path: OrderIdDto })
async getOrder(req: Request) {
  const order = await orders.find(req.path.id);
  if (!order) {
    throw new HttpError(404, 'No such order'); // or: throw { statusCode: 404, message: 'No such order' }
  }
  return { statusCode: 200, body: order };
}
```

> **Only errors meant for the client reach it.** Any other `Error` is answered with `500 Internal Server Error` and passed to the logger, also when it has a `statusCode` of its own. Errors from libraries and SDKs often carry one next to a message naming hosts, buckets or roles (`AccessDenied: arn:aws:iam::...`); before 3.8.8 such a message was sent to the client. To pass one on, catch it and throw an `HttpError` with a message you chose.

### Full controller example

```ts
import { get, post, patch, del, defineRequest, defineResponse, withAuth } from 'alado';
import { bearerAuth } from './auth/bearer.auth';
import { CredentialsDto, UserDto, Id } from './dto';

export class UserController {
  @get('/users', { tags: ['User'] })
  @defineResponse({
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: [],
  })
  async list(req) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: [],
    };
  }

  @post('/user', { tags: ['User'] })
  @defineResponse({
    statusCode: 201,
    headers: { 'Content-Type': 'application/json' },
    body: {},
  })
  @defineRequest({ body: CredentialsDto })
  async create(req) {
    return {
      statusCode: 201,
      headers: { 'Content-Type': 'application/json' },
      body: req.body,
    };
  }

  @patch('/user/:id', { tags: ['User'] })
  @withAuth(bearerAuth)
  @defineResponse({
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: {},
  })
  @defineRequest({
    path: Id,
    body: UserDto,
  })
  async update(req) {
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: req.body,
    };
  }

  @del('/user/:id', { tags: ['User'] })
  @withAuth(bearerAuth)
  @defineResponse({ statusCode: 204, title: 'Deleted' })
  @defineRequest({ path: Id })
  async remove(req) {
    return {
      statusCode: 204,
      headers: {},
      body: null,
    };
  }
}
```

---

## DTOs

DTOs are plain TypeScript classes with decorated properties. They define how request data is validated, transformed, and documented.

A DTO class may extend another one: it has the decorated properties of its parents as well as its own (`class UserDto extends ContactDto`), and a property decorated again in the subclass replaces the parent's definition.

### `validateProperty`

Validates an incoming property value. Runs before your handler.

```ts
import { validateProperty } from 'alado';

class CredentialsDto {
  @validateProperty({
    required: true,
    handler: (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    error: {
      statusCode: 400,
      message: 'Invalid email address',
    },
  })
  email: string = 'user@example.com';
}
```

A validator can be given on its own. A refused field is then answered with `400` and `Invalid <field>`; the same happens with `{ handler }` without `error`:

```ts
class CredentialsDto {
  @validateProperty(validate.string().email().required().build())
  email!: string; // 400 { "message": "Invalid email" }
}
```

- `handler` receives the raw value and must return `boolean | Promise<boolean>`
- returning `false` → framework returns the configured `error` automatically
- `handler` is called with `this` bound to the full `Request` object — you can access `this.auth`, `this.query`, etc.
- **do not use arrow functions** if you need access to `this`
- `required: true` refuses a request without the field. A validator built with `.required()` does the same, so `validate.string().email().required().build()` needs no `required: true` next to it (before 3.9.20 such a field was optional: a validator runs only on a value that is present)

---

## Validation

The project uses a built-in chainable validator — a lightweight, dependency-free TypeScript validation library with sync and async support.

### Basic usage

```ts
import { validate } from 'alado';

const isEmail = validate.string().email().required().build();
const isUsername = validate
  .string()
  .min(3)
  .max(20)
  .regex(/^[a-z0-9_]+$/)
  .build();
const isRole = validate.string().enum('admin', 'user', 'guest').required().build();
const isAge = validate.number().integer().min(18).max(120).required().build();
const isId = validate.string().objectId().required().build();
```

Each chain ends with `.build()` which returns `(input: any) => Promise<boolean>` — build once, reuse anywhere. For sync-only rules use `.buildSync()` to get a plain `boolean`.

---

### Entry points

```ts
validate.string(); // starts a string validator
validate.number(); // starts a number validator
validate.boolean(); // starts a boolean validator
validate.array(); // starts an array validator
validate.object(); // starts an object validator
validate.custom(fn); // starts with a custom rule
```

---

### Modifiers

| Method        | Description                                                               |
| ------------- | ------------------------------------------------------------------------- |
| `.required()` | Input must be present and not `""` (and not `null`, unless `.nullable()`) |
| `.optional()` | Input may be absent (`undefined`): then all rules are skipped (default)   |
| `.nullable()` | `null` is accepted and skips the other rules; without it `null` fails     |

Only a missing value counts as "not provided". A `null` or `""` that is sent goes through the rules like any other value: an optional `validate.number().min(18)` refuses `null`, an optional `validate.string().email()` refuses `""`, while a plain optional `validate.string()` accepts `""`. This also applies to `items()` and `shape()`: a `null` array item or property needs a `nullable()` validator.

---

### Available rules

**Type**

| Method      | Description                                                                                |
| ----------- | ------------------------------------------------------------------------------------------ |
| `string()`  | Must be a string                                                                           |
| `number()`  | Must be a finite number (not NaN, not `Infinity`: a JSON body can produce it with `1e999`) |
| `bigint()`  | Must be a bigint                                                                           |
| `boolean()` | Must be a boolean                                                                          |
| `array()`   | Must be an array                                                                           |
| `object()`  | Must be a plain object (not array, not null)                                               |

**String**

| Method            | Description                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `min(n)`          | Min length (string) or min value (number)                                                                     |
| `max(n)`          | Max length (string) or max value (number)                                                                     |
| `length(n)`       | Exact length                                                                                                  |
| `regex(pattern)`  | Must match RegExp                                                                                             |
| `email()`         | Valid email format                                                                                            |
| `uuid()`          | Valid UUID (any version)                                                                                      |
| `objectId()`      | Valid MongoDB ObjectId (24-char hex)                                                                          |
| `url(protocols?)` | Valid URL (parsed by `new URL()`) whose protocol is in `protocols` (default `['http', 'https', 'ws', 'wss']`) |
| `trim()`          | No leading/trailing whitespace                                                                                |

**Number**

| Method       | Description        |
| ------------ | ------------------ |
| `integer()`  | Must be an integer |
| `positive()` | Must be `> 0`      |
| `negative()` | Must be `< 0`      |

`min`, `max`, `integer`, `positive` and `negative` accept bigints as well.

Query and path values always arrive as strings, and so do the fields of a form body (urlencoded or multipart). When such a field is validated by a validator built from `validate.number()`, `validate.bigint()` or `validate.boolean()`, the string is converted before validation, and the handler gets the converted value. Header values are text as well and are converted the same way (3.13.16). For `boolean()` only `true` and `false` are converted (3.13.17). Accepted: decimal numbers with sign, fraction and exponent (`-1.5e3`), `0x` / `0o` / `0b` integers, digit separators (`1_000`), and for `bigint()` an optional `n` suffix (`123n`). Anything else (padded or empty text, `Infinity`, `NaN`, out-of-range values, integers past `Number.MAX_SAFE_INTEGER` for `number()`) stays a string and fails validation. A JSON body is typed already, so nothing is converted there: `"30"` is a string and fails `number()`. Note that `JSON.stringify` cannot serialise a bigint: convert it before putting it in a response body.

**Generic**

| Method            | Description                                                          |
| ----------------- | -------------------------------------------------------------------- |
| `enum(...values)` | Must be one of the provided values (also as one list: `enum(roles)`) |
| `custom(fn)`      | Any custom `(value) => boolean \| Promise<boolean>` function         |

**Object**

| Method          | Description                                                         |
| --------------- | ------------------------------------------------------------------- |
| `shape(schema)` | Validate each key against a nested validator                        |
| `minKeys(n)`    | Object must have at least `n` keys                                  |
| `maxKeys(n)`    | Object must have at most `n` keys                                   |
| `or(...keys)`   | At least one of the listed keys must be present and non-empty       |
| `xor(...keys)`  | Exactly one of the listed keys must be present (mutually exclusive) |

**Array**

| Method        | Description                           |
| ------------- | ------------------------------------- |
| `items(fn)`   | Every element must pass the validator |
| `minItems(n)` | Minimum array length                  |
| `maxItems(n)` | Maximum array length                  |
| `unique()`    | No duplicate values                   |

`min(n)`, `max(n)` and `length(n)` count the items of an array.

---

### Object shape

```ts
const isAddress = validate
  .object()
  .shape({
    street: validate.string().min(2).required().build(),
    city: validate.string().min(2).required().build(),
    country: validate.string().length(2).required().build(),
    zip: validate
      .string()
      .regex(/^\d{4,10}$/)
      .build(),
  })
  .required()
  .build();
```

> **A shape refuses keys it does not name.** `{ "city": "Kyiv", "isVerified": true }` fails a shape without `isVerified`, at any depth. Top-level request fields are stripped when unknown, but a validator cannot remove a key from a nested object, so an extra key would otherwise reach the handler and whatever stores the object. Accepting extra keys is an explicit choice: `shape(schema, { allowUnknownKeys: true })` checks the named keys only. The keys the XML parser adds to elements (`@ns`, `@attrs`) do not count as unknown on the elements of an XML body; in a JSON body they are keys like any other and are refused.

Shapes can be nested to any depth:

```ts
const isUser = validate
  .object()
  .shape({
    id: validate.string().objectId().required().build(),
    email: validate.string().email().required().build(),
    role: validate.string().enum('admin', 'user').required().build(),
    address: validate
      .object()
      .shape({
        city: validate.string().required().build(),
        country: validate.string().length(2).required().build(),
      })
      .build(),
  })
  .required()
  .build();
```

---

### Object key constraints and mutual exclusion

```ts
// at least one contact method required
const isContact = validate.object().or('email', 'phone').build();

// exactly one payment method
const isPayment = validate.object().xor('cardId', 'bankAccount').build();

// bounded key count
const isMeta = validate.object().minKeys(1).maxKeys(10).build();
```

---

### Cross-property conditionals

Rules that look at sibling fields. The `root` context is the object the field belongs to: inside `.shape()` that object, on a DTO field (`@validateProperty`) the fields of the same part of the request (`body`, `query`, ...), as their own validators see them.

#### `.when(key, is, then, otherwise?)`

If `root[key] === is`, apply `then` validator; otherwise apply `otherwise` (optional). `is` can be a single value or an array of values.

```ts
const isContact = validate
  .object()
  .shape({
    type: validate.string().required().build(),
    contact: validate
      .string()
      .when(
        'type',
        'email',
        validate.string().email().build(), // when type === 'email'
        validate
          .string()
          .regex(/^\+\d+$/)
          .build(), // otherwise (phone)
      )
      .required()
      .build(),
  })
  .build();

await isContact({ type: 'email', contact: 'a@b.com' }); // true
await isContact({ type: 'phone', contact: '+123456' }); // true
await isContact({ type: 'email', contact: '+123456' }); // false
```

Array `is` — match multiple values:

```ts
validate
  .string()
  .when(
    'role',
    [
      'admin',
      'superadmin',
    ],
    allowedFn,
    restrictedFn,
  )
  .build();
```

#### `.match(key, cases, fallback?)`

Switch-case style — dispatch to different validators based on `root[key]`.

```ts
const isLevel = validate
  .object()
  .shape({
    role: validate.string().required().build(),
    level: validate
      .number()
      .match(
        'role',
        {
          admin: validate.number().min(5).build(),
          viewer: validate.number().max(2).build(),
          editor: validate.number().min(1).max(4).build(),
        },
        validate.number().positive().build(),
      ) // fallback
      .required()
      .build(),
  })
  .build();

await isLevel({ role: 'admin', level: 7 }); // true
await isLevel({ role: 'viewer', level: 3 }); // false — max 2
```

---

### Array items

```ts
const isTagList = validate
  .array()
  .items(validate.string().min(1).max(30).required().build())
  .minItems(1)
  .maxItems(10)
  .unique()
  .required()
  .build();

const isOrderItems = validate
  .array()
  .items(
    validate
      .object()
      .shape({
        productId: validate.string().objectId().required().build(),
        quantity: validate.number().integer().positive().required().build(),
        price: validate.number().positive().required().build(),
      })
      .required()
      .build(),
  )
  .minItems(1)
  .required()
  .build();
```

Items are checked one after the other and the check stops at the first item that fails. An item validator built with `build()` costs no promise per item unless one of its rules is async, so a large array is as cheap as with `buildSync()`. Rules run in the order they are chained: put `maxItems()` before `items()` to refuse an oversized array before any item is looked at.

---

### Async validation

Any rule can return `Promise<boolean>`. Use `.custom()` for async rules.

```ts
const isAvailableEmail = validate
  .string()
  .email()
  .required()
  .custom(async (v) => {
    const taken = await db.users.exists({ email: v });
    return !taken;
  })
  .build();

const ok = await isAvailableEmail('new@example.com');
```

Rules run sequentially — cheap sync checks short-circuit before any async I/O fires. Inside `.shape()`, the validators of the keys run in parallel; `.items()` checks one item after the other and stops at the first that fails.

---

### Sync mode

If you have no async rules, use `.buildSync()` to get a plain `boolean` without `await`.

```ts
const isValidName = validate.string().min(2).max(50).buildSync();

isValidName('Pablo'); // true — no await needed
```

`.buildSync()` throws at runtime if any rule in the chain is async:

```
Error: Validator contains async rules — use .build() instead of .buildSync()
```

---

### Use with Alado `@validateProperty`

```ts
import { documentProperty, validateProperty, validate } from 'alado';

export class CredentialsDto {
  @validateProperty({
    required: true,
    handler: validate.string().email().required().build(),
    error: { statusCode: 400, message: 'Invalid email' },
  })
  @documentProperty({
    schema: { type: 'string', format: 'email' },
    example: 'user@example.com',
  })
  email: string = '';

  @validateProperty({
    required: true,
    handler: validate.string().min(8).required().build(),
    error: { statusCode: 400, message: 'Password must be at least 8 characters' },
  })
  @documentProperty({
    schema: { type: 'string', minLength: 8 },
    example: 'securePassword',
  })
  password: string = '';
}
```

### Validation errors

By default a request is refused with the `error` of the first field that fails, and the fields after it are not checked: `{ "message": "Invalid email" }`. With `validationErrors: 'all'` every field of every part is checked, files included, and the answer lists them (3.15.0):

```ts
initializeApplication({ serverOptions: { port: 3000, validationErrors: 'all' }, controllers: [UserController] });
```

```json
{
  "message": "Invalid email",
  "errors": [
    { "field": "body.email", "message": "Invalid email" },
    { "field": "body.password", "message": "Password must be at least 8 characters" },
    { "field": "files.avatar", "message": "File is required" }
  ]
}
```

- The status and `message` are those of the first refused field, the same as with `'first'`. Parts are checked in the order of `@defineRequest`, files last.
- `field` is the part and the declared field. A nested value (`shape()`, `items()`) is one field: its validator gives one answer.
- Validators and transforms of the other fields run too, so a request that is refused anyway costs more than with `'first'`.
- Only validation has the list. A refused credential, a failed access-control rule, a malformed JSON body or a `404` is `{ message }` as before.
- The `Error` schema of the OpenAPI document gets `errors`. For another shape, change `response.body` in a `beforeSend` [hook](#hooks).

---

### `documentProperty`

Adds OpenAPI/Swagger metadata to a property.

A field's schema comes from its validator: a validator built with `validate` describes its rules, so `validate.string().email().required().build()` is documented as `{ type: 'string', format: 'email' }` and listed as required, with no `@documentProperty`. `@documentProperty` adds `description` and `example`, and its `schema` (optional since 3.9.22) puts its keys on top of the derived ones. Rules that cannot be described (`custom()`, `when()`, `match()`, `trim()`, a `regex()` with the `i`, `m` or `s` flag) add nothing; a handler that is not built with `validate` gives an empty schema (any value), and a path parameter `{ type: 'string' }`.

| Validator rule                                       | OpenAPI                                                                                                       |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `string()`, `boolean()`, `array()`, `object()`       | `type`                                                                                                        |
| `number()` / `integer()`, `bigint()`                 | `type: 'number'` / `'integer'`                                                                                |
| `min(n)`, `max(n)`, `length(n)`                      | `minLength` / `maxLength` on a string, `minItems` / `maxItems` on an array, `minimum` / `maximum` on a number |
| `positive()`, `negative()`                           | `minimum: 0` / `maximum: 0` with `exclusiveMinimum` / `exclusiveMaximum: true`                                |
| `email()`, `uuid()`, `url()`                         | `format: 'email'` / `'uuid'` / `'uri'`                                                                        |
| `regex(p)`, `objectId()`                             | `pattern` (further patterns in `allOf`)                                                                       |
| `enum(...)`                                          | `enum` (with `null` when `nullable()`)                                                                        |
| `nullable()`                                         | `nullable: true`                                                                                              |
| `items(v)`, `minItems(n)`, `maxItems(n)`, `unique()` | `items` (from `v`), `minItems`, `maxItems`, `uniqueItems`                                                     |
| `shape(s)`                                           | `properties`, `required`, `additionalProperties: false` unless `allowUnknownKeys`                             |
| `minKeys(n)`, `maxKeys(n)`                           | `minProperties`, `maxProperties`                                                                              |
| `or(...keys)`, `xor(...keys)`                        | `anyOf` / `oneOf` of `required` groups, in `allOf`                                                            |

On a body property, `description` and `example` are documented with its schema.

```ts
import { documentProperty } from 'alado';

class UserDto {
  @documentProperty({
    schema: {
      type: 'string',
      minLength: 2,
      maxLength: 50,
    },
    description: 'The user display name',
    example: 'John Doe',
  })
  name: string = 'John Doe';
}
```

Supports the full OpenAPI `PropertyDefinitionSchema`:

```ts
interface PropertyDefinitionSchema {
  type?: string; // 'string' | 'number' | 'boolean' | 'object' | 'array'
  format?: string; // 'email' | 'uuid' | 'date-time' | ...
  default?: any;
  nullable?: boolean;
  enum?: any[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  items?: PropertyDefinitionSchema; // for arrays
  properties?: Record<string, PropertyDefinitionSchema>; // for objects
  oneOf?: PropertyDefinitionSchema[];
  anyOf?: PropertyDefinitionSchema[];
  allOf?: PropertyDefinitionSchema[];
}
```

---

### `transformProperty`

Transforms a property value before it reaches your handler. It runs on a value its validator accepted, so the field needs `@validateProperty` too.

```ts
import { transformProperty, validate, validateProperty } from 'alado';

class QueryDto {
  @validateProperty({
    handler: validate.number().integer().positive().build(),
    error: { statusCode: 400, message: 'Invalid page' },
  })
  @transformProperty((page: number) => Math.min(page, 1000))
  page: number = 1;

  @validateProperty({
    handler: validate.string().email().build(),
    error: { statusCode: 400, message: 'Invalid email' },
  })
  @transformProperty((email: string) => email.toLowerCase())
  email: string = '';
}
```

---

### `fileUploadProperty`

Marks a DTO property as a file upload field with MIME type and size validation.

```ts
import { fileUploadProperty } from 'alado';

export class UserFilesDto {
  @fileUploadProperty({
    mimetypes: [
      'image/png',
      'image/jpeg',
    ],
    maxSize: 2 * 1024 * 1024, // 2MB in bytes
    required: true,
    maxSizeError: {
      statusCode: 413,
      message: 'File must not exceed 2MB',
    },
    mimetypeError: {
      statusCode: 415,
      message: 'Only PNG and JPEG images are allowed',
    },
    requiredError: {
      statusCode: 400,
      message: 'Avatar file is required',
    },
  })
  avatar: string = '/path/to/avatar.png';
}
```

The MIME type of an upload is whatever the client declares, so for types with a fixed signature — `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `application/pdf` and `application/zip` — the first bytes of the file must match it too, or the request gets `mimetypeError`. Types without a signature (plain text, CSV, JSON, SVG...) are only checked against `mimetypes`. Set `verifyContent: false` on a field to skip the content check. Never serve an uploaded file back with the client's MIME type without your own check: an "image" can be an HTML page.

---

### Combining decorators

Decorators stack — use them together for full validation + documentation:

```ts
export class Id {
  @validateProperty({
    required: true,
    handler: (value) => /^[0-9a-f-]{36}$/.test(value),
    error: {
      statusCode: 400,
      message: 'Invalid UUID',
    },
  })
  @documentProperty({
    schema: {
      type: 'string',
      format: 'uuid',
    },
    example: '7ef5ed25-53b1-432f-96ec-8e35d830eb9c',
    description: 'Resource identifier',
  })
  id: string = '7ef5ed25-53b1-432f-96ec-8e35d830eb9c';
}
```

---

## Authentication

Define a `RequestAuthentication` config object and pass it to `@withAuth`.

```ts
// src/modules/user/auth/bearer.auth.ts
import { RequestAuthentication } from 'alado';
import { DataStore } from '@data-store';

export const bearerAuth: RequestAuthentication = {
  inputProperty: 'headers.x-api-key', // where to read the token from
  outputProperty: 'auth.user', // where to write the result on req
  handler(value: string) {
    return DataStore.findUserByToken(value); // return user or null/undefined
  },
  error: {
    statusCode: 401,
    message: 'Unauthorized',
  },
};
```

> **Authentication is required unless you say otherwise.** `required` defaults to `true`: a route with `@withAuth` refuses every request without valid credentials with `error`, also when `required` is left out. Only an explicit `required: false` lets requests through anonymously (see [Optional auth](#optional-auth)).

The `inputProperty` supports dot-notation and can point to any part of the request:

| `inputProperty`         | Reads from           |
| ----------------------- | -------------------- |
| `headers.x-api-key`     | Request header       |
| `headers.authorization` | Authorization header |
| `query.api_token`       | Query parameter      |
| `body.token`            | Request body field   |
| `path.token`            | Path parameter       |

The resolved value from `handler` is set at `outputProperty` on the request object, making it available as `req.auth.user` in your handler.

`handler` should return `null`/`undefined` for credentials it does not accept (`false` and `''` refuse them too; `0` is accepted, it may be a user id). A thrown error gets the client `error` (or, with `required: false`, the request goes on anonymously). How it is logged depends on what was thrown:

- an error with a 4xx `statusCode` (`throw { statusCode: 401 }`, or an `Error` with `statusCode: 401`) is a refusal of the credentials and is logged only with `verbose: true`, like other client errors;
- anything else is a failure of the handler (a database down, a bug) and is always logged.

Libraries that throw on a bad token, such as `jwt.verify`, need their error turned into one of the first two, or every request with a junk token writes an error to the log:

```ts
handler(token: string) {
  try {
    return jwt.verify(token, secret);
  } catch {
    return null; // or: throw { statusCode: 401 }
  }
},
```

The value at `inputProperty` is checked before `handler` runs (the rest of the request is validated only after authentication). If the route declares a validator for that field (for example `body.token` in the request DTO), that validator decides, and it runs only this once for the request (request validation reuses the result); otherwise only a string is accepted. The handler gets the value as sent: query and path values stay strings even when a `number()` validator converts them for `req.query` / `req.path`. Anything else, such as an object from a JSON body or an array from a repeated query key, gets the configured `error` and `handler` is not called.

When `inputProperty` reads a header, a query parameter or a path parameter, the request body is read only after authentication (and after access control, unless a rule reads `body.*`). A refused request never has its body parsed; its connection is closed after the error response when the body is larger than `maxBodySizeBytes` or chunked.

### Optional auth

Set `required: false`, explicitly, for soft checking (leaving `required` out means `true`): missing or invalid credentials, or a `handler` that throws, leave the request anonymous instead of refusing it:

```ts
export const optionalAuth: RequestAuthentication = {
  required: false, // won't return 401 if token is missing or invalid
  inputProperty: 'headers.authorization',
  outputProperty: 'auth.user',
  handler: (token) => UserService.findByToken(token),
  error: {
    statusCode: 401,
    message: 'Unauthorized',
  },
};
```

### Several strategies

`@withAuth` takes any number of arguments. Every argument is an **alternative**, and one passing alternative is enough. An array argument is a **group**: every strategy in it must pass.

```ts
@withAuth(bearerAuth, apiKeyAuth)               // a bearer token OR an API key
@withAuth([apiKeyAuth, bearerAuth])             // an API key AND a bearer token
@withAuth(allOf(apiKeyAuth, bearerAuth))        // the same group, spelled out
@withAuth([apiKeyAuth, bearerAuth], shareLink)  // (API key AND bearer token) OR a share link
```

- Alternatives are tried in the order given; the first one that passes wins and the ones after it are not run (their handlers are not called). Inside a group, the first strategy that refuses ends the group.
- A missing credential just moves on to the next alternative. So does a `handler` that throws: the exception is logged and that strategy counts as refused.
- Every strategy writes its result to its own `outputProperty`, so the handler can tell which one let the request in (`req.auth.user` or `req.auth.client`). Results are written only for the alternative that passed: a group that fails half-way leaves nothing in `req.auth`.
- When no alternative passes, the answer is the `error` of the first alternative whose credential was sent and refused ("invalid token" rather than "missing API key"), or, if no credential was sent at all, the `error` of the first alternative.
- In a group, a `required: false` strategy runs and writes its result when its credential is valid, but never fails the group: `[apiKeyAuth, optionalBearerAuth]` needs the API key and picks up the user when a token comes with it. Alternatives made only of `required: false` strategies let anonymous requests through; they cannot be mixed with alternatives that need credentials (those would never refuse anything), and startup fails if they are. An optional alternative that authenticates nobody (no credential, or one refused) does not end the search: `@withAuth(optionalBearerAuth, optionalApiKeyAuth)` with only an API key is authenticated by the API key. When no alternative authenticates, the request goes on with the first alternative's result, as with a single optional strategy.
- When any strategy reads `body.*`, the body is read before authentication, and a `GET` route with such a strategy fails at startup (`BODY_NOT_ALLOWED`).

> **Arrays and spreading.** `@withAuth([a, b])` needs both, but `@withAuth(...[a, b])` passes `a` and `b` as two alternatives and accepts either one: spreading a list turns AND into OR without any error. Prefer `allOf(a, b)` for a group, and never spread a list into `@withAuth`.

The same works without decorators, in `Context.auth`: one `RequestAuthentication`, or a list of alternatives in which a nested list is a group (`auth: [[apiKeyAuth, bearerAuth], shareLink]`). The list is checked when the route is registered: an empty list or group, a group inside a group, or the same strategy twice in one group fail at startup.

---

## Access Control

The `@accessControl` decorator provides a flexible and intuitive way to implement permission checking on your route handlers. It allows you to validate that requests meet specific authorization requirements by comparing values from the incoming request against expected values.

### Configuration

```typescript
export type AccessControlConfig<T> = {
  /**
   * The property path to extract from the request.
   * Examples: 'auth.user.id'
   */
  inputProperty: string;

  /**
   * Optional transformation function to process the extracted value.
   * Useful for normalizing or converting data types before comparison.
   */
  transformInputProperty?: (inputPropertyValue: unknown) => T | Promise<T>;

  /**
   * Property path to compare against in the request.
   * Examples: 'path.id' (URL parameter), 'body.user.id' (request body)
   */
  compareWithProperty?: string;

  /**
   * The expected value to compare against.
   * Use this if you have a fixed value rather than a dynamic property path.
   */
  expectedValue?: T;

  /**
   * Custom access control handler for complex permission logic.
   * Receives the extracted input value and should return true if access is granted.
   */
  accessControlHandler?: (inputPropertyValue: unknown) => Promise<boolean>;

  /**
   * HTTP status code to return when access is denied.
   * Commonly 403 (Forbidden) or 401 (Unauthorized).
   */
  statusCode: number;

  /**
   * User-friendly error message displayed when access is denied.
   */
  message: string;
};
```

String values are compared in constant time, so a rule that checks a secret (`headers.x-api-key` against `expectedValue`) does not tell how much of a guess was right.

Either provide `compareWithProperty` to compare two request values, or `expectedValue` to check against a fixed value or `accessControlHandler` to implement complex logic.

Rules are checked when the route is registered, because a broken rule would otherwise let every request through. Startup fails with an error naming the rule (`Context.accessControl[0]...`) when `accessControl` is neither an array nor `{ anyOf: [...] }`, a rule has an unknown property (a typo such as `expectedValu`), `inputProperty` or `compareWithProperty` does not start with a request property (`headers`, `query`, `path`, `body`, `rawBody`, `files`, `auth`, `ip`, `origin`, `method`, `url`), `statusCode` or `message` is missing, or the rule has none of `expectedValue`, `compareWithProperty` and `accessControlHandler`.

With `compareWithProperty`, access is denied when either value is missing (`undefined` or `null`), before or after `transformInputProperty`: two missing values never count as a match.

Rules run before request validation, so an `inputProperty` that reads the request itself (`headers.*`, `query.*`, `path.*`, `body.*`) is checked first, as the auth input is. A field with a declared validator (for example `ownerId` in the body DTO for `body.ownerId`) is checked by that validator, once for the request. Any other request value must be a string, number, boolean or bigint. An object or an array, such as `{ "$ne": null }` from a JSON body, denies access with the rule's `statusCode` and `message`, before `transformInputProperty` or `accessControlHandler` see it. Values the application set, such as `auth.*`, are not checked. A declared field is given to `transformInputProperty` and `accessControlHandler`, and compared with `expectedValue`, as the route's handler gets it: `path.id` declared with `validate.number()` is the number `5`, not `"5"`. A path written with brackets is read and checked the same way: `body[ownerId]` is `body.ownerId`, `query[role]` is `query.role`, and `headers[X-Api-Key]` matches the header whatever case the client sends.

### Usage Example

```typescript
@patch('/user/:id', { tags: ['User'] })
@accessControl([{
  inputProperty: 'auth.user.id',
  transformInputProperty: async (v: unknown) => v.toString(),
  compareWithProperty: 'path.id',
  statusCode: 403,
  message: 'Access Denied'
}])
@withAuth(bearerAuth)
public async update(req: Request) {
  // Only allow users to update their own profile
  const { path, body } = req;
  const user = DataStore.getUser(path.id);
  if (user) {
    DataStore.setUser(path.id, body as UserDto);
  }
  return { statusCode: user ? 200 : 404, body: user || { message: 'Not Found' } };
}
```

In this example, the decorator ensures `auth.user.id` matches `path.id` before the handler executes. If access is denied, a 403 response is returned.

### Multiple Rules

`@accessControl` combines rules the same way `@withAuth` combines strategies:

- an array is a group whose rules must all pass: `@accessControl([isMember, isOwner])` (as before; `allOf(isMember, isOwner)` is the same);
- separate arguments are alternatives, any one of which is enough: `@accessControl(isAdmin, isEditor)`;
- both together: `@accessControl([isMember, isOwner], isAdmin)` lets in a member who owns the resource, or an admin.

```ts
import { accessControl, allOf } from 'alado';

@patch('/posts/:id')
@accessControl(allOf(isMember, isPostOwner), isAdmin)
@withAuth(bearerAuth)
async update(req: Request) {}
```

> **Arrays and spreading.** As with `@withAuth`, `@accessControl(...rules)` passes the rules as alternatives and allows a request any one of them accepts. Pass the list itself (`@accessControl(rules)`) or `allOf(...rules)` when all must pass.

Alternatives are tried in order and the first whose rules all pass allows the request; the rules of later alternatives are not run. When none passes, the response is the error of the first alternative (its first refusing rule): put the alternative most clients are expected to meet first. `@accessControl()` without a rule throws.

Without decorators, `Context.accessControl` takes a list of rules that must all pass (`[isMember, isOwner]`), or `{ anyOf: [...] }` for alternatives, each a rule or an array of rules: `{ anyOf: [[isMember, isPostOwner], isAdmin] }`. A list is AND here (unlike `Context.auth`, where a list is OR) because that is what it always meant. An empty `anyOf`, an empty group (it would allow every request) or a group inside a group throws when the route is registered, with the position of the rule in the message (`Context.accessControl.anyOf[0][1]...`).

---

## File Uploads

1. Define a files DTO:

```ts
// src/modules/user/dto/user-files.dto.ts
import { fileUploadProperty } from 'alado';

export class UserFilesDto {
  @fileUploadProperty({
    mimetypes: ['image/png'],
    maxSize: 1048576, // 1MB
    required: true,
    maxSizeError: {
      statusCode: 413,
      message: 'Max size is 1MB',
    },
    mimetypeError: {
      statusCode: 415,
      message: 'Only PNG allowed',
    },
    requiredError: {
      statusCode: 400,
      message: 'File is required',
    },
  })
  avatar: string = '';
}
```

2. Use in controller:

```ts
import { createWriteStream } from 'fs';

@post('/user/:id/avatar', { tags: ['User'] })
@withAuth(bearerAuth)
@defineRequest({ path: Id, files: UserFilesDto })
setAvatar(req) {
  const { avatar } = req.files;
  // avatar = { stream: Readable, size: number, mimetype: string, filename: string }

  const writeStream = createWriteStream(`./uploads/user-${req.path.id}.png`);
  avatar.stream.pipe(writeStream);

  return {
    statusCode: 202,
    headers: { 'Content-Type': 'application/json' },
    body: { message: 'Upload accepted' },
  };
}
```

`filename` is the name the client sent (`filename="..."`), decoded as UTF-8, without its directories: `../../etc/passwd` is `passwd`, `C:\Users\me\cv.pdf` is `cv.pdf`, and `.` or `..` is `''`. Control characters (U+0000–U+001F, U+007F–U+009F: NUL, line breaks, tabs, terminal escapes) are removed from it and from the field name, so neither can break a file system call or rewrite a log line. Nothing else is checked (it may still be empty, very long, or hold characters your file system refuses), so never use it as a path as it is (the example above builds its own). `mimetype` is the part's media type alone, lower-cased (`Text/Plain; charset=utf-8` is `text/plain`), and is compared with `mimetypes` that way. A file part without a `Content-Type` is kept as `application/octet-stream`, so only a field whose `mimetypes` include that type accepts it.

A multipart body is read whole or not at all: one without a `boundary` parameter, without its first delimiter or cut off before the close delimiter (`--boundary--`) is refused with `400 Malformed multipart body`, instead of giving the handler the parts that arrived. An empty body is an empty form.

> **One file per field name by default.** A request may carry one file under each file field name: a second file under the same name (`<input type="file" multiple>`, `docs[]` sent twice) is refused with `400 Too many files under one field name`. Accepting several files is an explicit choice: set `parsing: { maxFilesPerField: n }` in `AladoServerOptions` (`0` for no limit). File parts under a name the route does not declare are skipped while the body is parsed. Text fields are not limited per name, but the whole body is: `parsing.maxParts` (default **1000**, `0` for no limit) caps the parts of one body, text fields and files together, and a body with more is refused with `400 Too many multipart parts` before any field is built.

When several files are allowed, `parsing.repeatedFiles` says how they are given: `'last'` (default) keeps the last one; `'array'` gives a field sent more than once, or as `name[]`, as an array of `UploadedFile` in the order sent, and checks every file of it against the field's rules. The `Request` type keeps a single `UploadedFile` per field: cast (`req.files.docs as unknown as UploadedFile[]`) for fields that can repeat.

```ts
initializeApplication({
  serverOptions: { port: 3000, parsing: { maxFilesPerField: 10, repeatedFiles: 'array' } },
  controllers: [DocumentController],
});
```

3. Respond with Stream:

```ts
@get('/user/:id/avatar', { tags: ['User'] })
@withAuth(bearerAuth)
@defineResponse({
  statusCode: 200,
  title: 'OK',
  headers: { 'Content-Type': 'image/png' },
  body: {},
})
@defineRequest({ path: Id })
public getAvatar(req: Request) {
  const readStream = createReadStream(`./uploads/user-${req.path.id}.png`);
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'image/png' },
    body: readStream,
  };
}
```

If a file stream cannot be opened, the response is `404 Not Found` for a missing file and `500` for any other error. A stream that fails after the response has started closes that connection, and a client that disconnects mid-download closes the stream.

### `xml-request-body`

When a request arrives with a `Content-Type` of `text/xml` or `application/xml`, Alado automatically parses the raw body into a plain JavaScript object before your handler runs — no configuration needed, and no external XML library involved. `req.body` behaves the same way it does for JSON requests.
(>=2.6.0)

### How the conversion works

- **Elements become object keys.** Each XML tag becomes a key in the resulting object, with its children nested underneath.
- **Repeated sibling tags collapse into an array.** `<item>a</item><item>b</item>` becomes `item: ['a', 'b']` rather than overwriting the key.
- **Leaf elements become plain strings.** `<name>Daniel</name>` becomes `name: 'Daniel'` — no wrapper object, no type coercion (numeric-looking text like `"10000.00"` is kept exactly as written, since silently converting it to a JS number would lose precision on monetary values).
- **Attributes are namespaced under `@attrs`.** An element like `<amount currency="USD">100</amount>` becomes `{ '@attrs': { currency: 'USD' }, '#text': '100' }`, keeping attribute data separate from element data and text content.
- **Text next to child elements is kept under `#text`.** `<p>Total: <b>5</b> EUR</p>` becomes `p: { b: '5', '#text': 'Total: EUR', '@ns': null }` (the text pieces, joined). Whitespace used only for indentation is dropped.
- **CDATA sections are unwrapped automatically**, and their contents treated as plain text, spaces and line breaks included (text outside CDATA is trimmed).
- **One root element.** Text before it, or anything after it other than whitespace and comments, gets `400 Invalid XML body`.
- **Well-formed only.** An attribute repeated on one element, or a character reference to a character XML does not allow (`&#0;` and other control characters, a surrogate half such as `&#xD800;`, `&#xFFFE;`), gets `400 Invalid XML body`.
- **Namespaces resolve to local names.** For SOAP envelopes or ISO 20022 style payment messages, elements are keyed by their local name regardless of which prefix the sender used (`soapenv:Body` and `soap:Body` parse identically if they share a namespace). Each element also carries an `@ns` field with its resolved namespace URI, so elements sharing a local name across different namespaces stay distinguishable.

Because the contract is identical to JSON, everything documented under [`defineRequest`](#definerequest) and [DTOs](#dtos) — `@validateProperty`, `@documentProperty`, `@transformProperty`, auto-generated OpenAPI schemas applies to XML bodies without any extra setup.

---

## Hooks

Hooks are functions alado calls at fixed points of every request: for a request id, an access log, metrics, a maintenance switch, a cache. There is no `next()`: a hook returns nothing to let the request go on, or a response to answer it.

| Hook            | When                                                                                | It may                                                                |
| --------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `onRequest`     | Before routing: for every request, also unknown paths, the docs and CORS preflights | Answer the request (return a response, or throw an `HttpError`)       |
| `beforeHandler` | After authentication, access control and validation, right before the handler       | Answer the request: the handler is then not called                    |
| `beforeSend`    | Before a response is written: the handler's, a hook's, or an error                  | Change `statusCode`, `headers` and `body`, or return another response |
| `onFinished`    | After the response was written to its end, or the connection ended first            | Only observe: it is not awaited                                       |

```ts
import { randomUUID } from 'node:crypto';
import { initializeApplication, HttpError } from 'alado';

const app = initializeApplication({
  serverOptions: {
    port: 3000,
    hooks: {
      onRequest: (req) => {
        req.state.id = req.headers['x-request-id'] || randomUUID();
        if (maintenance.on) {
          throw new HttpError(503, 'Maintenance'); // or: return { statusCode: 503, body: { message: 'Maintenance' } }
        }
      },
      beforeSend: (req, res) => {
        res.headers = { ...res.headers, 'X-Request-Id': req.state.id };
      },
      onFinished: (req, { statusCode, durationMs, aborted }) => {
        // req.route.path is the path as registered ("/users/:id"), so one label per route
        metrics.observe(req.method, req.route?.path ?? 'unmatched', statusCode, durationMs);
        console.log(
          req.state.id,
          req.method,
          req.url,
          statusCode,
          `${durationMs.toFixed(1)} ms`,
          aborted ? 'aborted' : '',
        );
      },
    },
  },
  controllers: [UserController],
});
```

Each hook is one function or a list of them, run in order. A route adds its own with `@hooks` (or `hooks` in the route context of `app.get(...)`); they run after the server's hooks of the same kind:

```ts
import { get, hooks, Request } from 'alado';

@get('/reports/:id')
@hooks({
  beforeHandler: async (req: Request) => {
    const cached = await cache.get(req.url);
    return cached ? { statusCode: 200, body: cached } : undefined; // a response: the handler is not called
  },
})
@defineRequest({ path: ReportIdDto })
async getReport(req: Request) { ... }
```

`@hooks` is applied once per method and goes below the HTTP method decorator, as `@withAuth` does. A route has no `onRequest`: it runs before a route is known.

- **`req.state`** is an empty object for every request, also without hooks. alado never reads it: what a hook leaves there is there for the hooks after it and for the handler.
- **`req.route`** is `{ method, path }` of the route that answers, `path` as registered (`/users/:id`). It is unset in `onRequest`, and in `beforeSend` and `onFinished` when no route matched (`404`, `405`, the docs). A `HEAD` request answered by a `GET` route has that route's `GET`.
- **`onRequest`** sees `request`, `ip`, `origin`, `method`, `url`, `headers` and `state` only: `path`, `query`, `body` and `auth` are filled in later, for the route.
- **`beforeSend`** gets a copy of the response, so a handler that returns the same object for every request is not changed by it. It runs for API responses, errors included (`404`, `405`, a refused or invalid request, an exception), but not for the docs, CORS preflights, and the `503` of `handlerTimeoutMs`, which is written from a timer.
- **`onFinished`** is called once for every request, the ones above included. `statusCode` is `0` and `aborted` is `true` when the client left before a response.
- **Errors.** A hook that throws is handled as a handler that throws: an `HttpError` (or `{ statusCode, message }`) is the answer, anything else is `500` and goes to the logger. A `beforeSend` hook that fails is answered with `500` without running the hooks again. An `onFinished` hook that throws, or whose promise rejects, is logged and changes nothing.
- **Timeouts.** `handlerTimeoutMs` covers the `beforeHandler` hooks and the handler together. `onRequest` and `beforeSend` have no limit of their own: keep them short.
- **Startup.** Hooks are checked when the server is created and when a route is defined: a value that is not a function, or a name that is not a hook (`onFinish`), throws there and not on the first request.
- **Cost.** Without hooks a request does no extra work. With hooks, only the kinds that are set run; the duration is measured only when there is an `onFinished` hook.

---

## Rate Limiting

`rateLimit` lets one IP address make a number of requests per window of time; a request over it is answered with `429 Too Many Requests` and a `Retry-After` header (seconds), before authentication, before the body is read and before the handler.

```ts
const app = initializeApplication({
  serverOptions: {
    port: 3000,
    trustProxy: 1, // behind a proxy: see below
    rateLimit: { requests: 100, windowMs: 60_000 },
  },
  controllers: [UserController],
});
```

| Option        | Type      | Description                                                                                                                                                                                |
| ------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `requests`    | `number`  | How many requests an address may make within `windowMs`                                                                                                                                    |
| `windowMs`    | `number`  | The window, in milliseconds                                                                                                                                                                |
| `perEndpoint` | `boolean` | `false` (default): an address has one count for the whole API. `true`: one count per endpoint (method and path as registered, so `/users/1` and `/users/2` are one endpoint, `/users/:id`) |

A route sets its own limit with `@rateLimit`, in place of the server's: it has a count of its own, per address for that route, and its requests are not counted for the server's limit. `@rateLimit(false)` leaves a route without a limit.

```ts
import { post, get, rateLimit } from 'alado';

@post('/login')
@rateLimit({ requests: 5, windowMs: 60_000 }) // 5 attempts a minute per address, whatever the limit of the API
@defineRequest({ body: LoginDto })
async login(req: Request) { ... }

@get('/health')
@rateLimit(false)
async health() { ... }
```

`@rateLimit` is applied once per method and goes below the HTTP method decorator. With `app.get(...)`, the same value is `rateLimit` in the route context.

- **Behind a proxy, set `trustProxy`.** Requests are counted by `req.ip`. Without `trustProxy` that is the address of the proxy or load balancer, so all clients share one count and the limit is reached by everyone together.
- **Counts are kept in memory, per process.** With several processes (PM2 cluster, several containers) each one counts for itself, so an address gets up to the limit from each of them: divide `requests` by the number of processes, or limit in the proxy in front of them. Counts start from zero when the process restarts.
- **Sliding window.** The requests of the last `windowMs` are estimated from the count of the current window and of the one before it, so a burst at the end of one window and another at the start of the next do not get twice the limit through. A refused request is not counted.
- **IPv6** addresses are counted by their `/64` network: a provider gives one customer a whole `/64`, so single addresses would be a new count for every request.
- **What is counted:** every request that reaches a route, and those that reach none (`404`, `405`, the docs), which share one count per address under `perEndpoint`. A `HEAD` answered by a `GET` route is counted with it. CORS preflights are not counted.
- **Memory.** A limit counts up to 100 000 addresses at a time; above that the one that came first is dropped to make room. Addresses not seen for two windows are removed as new ones arrive.
- **Hooks.** `onRequest` runs before the limit; a `429` goes through `beforeSend` and is seen by `onFinished`. See [Hooks](#hooks).
- **OpenAPI.** A route under a limit, its own or the server's, lists the `429` response.
- **Startup.** A limit is checked when the server is created and when a route is defined: `requests` and `windowMs` are numbers from 1, and a name that is not an option (`window`) throws.

---

## Event Streams

`eventStream()` makes a response that sends events while your function produces them (server-sent events, what `EventSource` reads and AI APIs answer with):

```ts
import { eventStream, post, defineRequest, TypedRequest } from 'alado';

@post('/chat')
@defineRequest({ body: ChatDto })
async chat(req: TypedRequest<{ body: ChatDto }>) {
  // before the stream starts an error is still an ordinary answer: throw new HttpError(402, '...')
  const tokens = await this.model.stream(req.body.prompt, { signal: req.signal });
  return eventStream(async (stream) => {
    for await (const token of tokens) {
      await stream.send({ event: 'token', data: { token } });
    }
  });
}
```

The stream ends when the function does. The headers, the framing of events, a heartbeat and the end of the stream are taken care of.

- **`stream.send({ data, event?, id?, retry? })`**: `data` is sent as text when it is a string, as JSON otherwise. Await it: it waits while the client is slow, so the events do not pile up in memory.
- **When the client leaves**, an awaited `send()` rejects, which ends your loop, and `req.signal` fires. Neither is logged as a failure. Clean up in `finally`.
- **A source that calls back** (an event emitter, a Redis subscription) waits for `stream.closed`:

```ts
return eventStream(async (stream) => {
  const listener = (order: Order) => stream.send({ event: 'order', data: order });
  orders.on('created', listener);
  await stream.closed;
  orders.off('created', listener);
});
```

- **Heartbeat:** a comment every 15 seconds keeps proxies from closing a quiet stream: `eventStream(fn, { heartbeatMs: 30_000 })`, `0` for none. nginx is told not to buffer the stream (`X-Accel-Buffering: no`).
- **Reconnecting:** `EventSource` connects again on its own and sends the last `id` it got: `req.headers['last-event-id']`.
- **An error in the function** is logged and closes the connection: the status has been sent by then. To tell the client why, send an event of your own.
- **Limits:** `handlerTimeoutMs` covers the handler, not the stream. `stop()` lets open streams go on for up to `stopTimeoutMs`.
- **In the docs:** declare `@defineResponse({ statusCode: 200, headers: { 'Content-Type': 'text/event-stream' }, body: { token: 'text' } })`, with an example of the JSON in `data`. It is documented as the `itemSchema` of OpenAPI 3.2.

---

## Compression

`compression: true` compresses answers with Brotli or gzip, whichever the client prefers in `Accept-Encoding` (Brotli when it has no preference):

```ts
initializeApplication({
  serverOptions: {
    port: 3000,
    compression: true, // or { threshold: 1024, encodings: ['br', 'gzip'] }
  },
  controllers: [UserController],
});
```

It is off by default. Where nginx or a CDN stands in front, let it compress: it does so without taking CPU time from Node.

- **What:** JSON, text, XML, SVG, JavaScript and the like, from `threshold` bytes (1024). Images, video, archives, `206` parts and event streams are sent as they are. The docs are compressed too.
- **Streams** are compressed while they are sent, and every chunk leaves at once.
- **Headers:** `Content-Encoding` and `Vary: Accept-Encoding` are set, a strong `ETag` becomes weak (`W/"..."`), and `Content-Length` is that of the compressed body.
- **To leave one answer alone**, send it with `Cache-Control: no-transform`. An answer that already has a `Content-Encoding` is not touched.
- **Security:** an answer that holds a secret (a CSRF token) next to text the client sent can leak the secret through its compressed size ([BREACH](https://www.breachattack.com/)). Send such answers with `no-transform`.

---

## OpenAPI / Swagger

Alado generates OpenAPI 3.2 documentation automatically from your decorators. No extra config needed — just enable it in server options:

```ts
const app = initializeApplication({
  serverOptions: {
    port: 3000,
    openApiDoc: {
      enable: true,
      route: '/', // serve Swagger UI at this path
      info: {
        title: 'My API',
        description: 'Auto-generated with Alado',
        version: '1.0.0',
      },
    },
  },
  controllers: [UserController],
});
```

With `enable: true`, `route` (a string; `''` is the same as `'/'`) and `info` (an object of strings: `title`, `version`, `description`) are required; a missing or wrong one stops the server at startup with an error naming it (`AladoServerOptions.openApiDoc.info should be an object ...`).

Open `http://localhost:3000/` to view the Swagger UI. The page title (the browser tab) is `Alado | <info.title>`, `Alado | My API` here, or `Alado` when `info.title` is empty.

The OpenAPI document is served under `route` as well: `/docs/swagger.json` when `route` is `/docs` (`/swagger.json` only when `route` is `/`). Swagger UI's own files are served only under `route` too (for example `/docs/swagger-ui.css`), so the docs never take over paths of your API. The docs answer `HEAD` like `GET` (same status and headers, no body). With CORS enabled they carry the same CORS headers as the API, so a Swagger UI or a client generator on an allowed origin can load `swagger.json`. The docs are public: there is no auth in front of them, so enable them only where the API description may be read. Registering a `GET` or `HEAD` route on a path the docs answer (the docs page, `swagger.json`, a Swagger UI file) throws an `AladoConfigurationError` with `code: 'ROUTE_RESERVED_FOR_OPEN_API'`. If they should not be public, leave `openApiDoc` disabled in production or keep the docs route behind your proxy's access control. Only web assets from `swagger-ui-dist` are served (no `package.json`, `README` or license files).

The document is OpenAPI 3.2.0 since 3.15.4, the first version with a `query` operation; before, it said 3.0.0, which does not allow one. Schemas in `@documentProperty` are written as before (`nullable: true`, `exclusiveMinimum: true`) and served in the dialect of 3.2 (`type: ['string', 'null']`, `exclusiveMinimum: 0`). Swagger UI shows and calls `QUERY` routes. A client generator that reads your `swagger.json` has to support 3.2 (or ignore the version): check yours before you upgrade.

Documentation is built from:

- `@get`, `@post`, etc. → endpoint paths and methods
- `tags`, `title`, `description` in decorator options → grouping and descriptions
- `@defineRequest` + DTO `@validateProperty` (its `validate` chain) and `@documentProperty` → request schema
- `@defineResponse` → response schema
- `isHidden: true` → excludes endpoint from docs (the route still answers)
- `disable: true` → the route does not exist: not in the docs, not served

---

## API Reference

### CORS for many partners

When the callers are other companies' web apps, too many or unknown to list, choose by how they authenticate:

- **Tokens or API keys** (`Authorization`, `X-Api-Key`): the calling code adds them, a foreign site does not have them. `allowedOrigin: '*'` without `allowedCredentials` lets any origin call the API, and is safe: no credential is sent on its own.
- **Cookies with `SameSite=Lax` or `Strict`**: browsers leave them out of cross-site requests, so `'*'` with `allowedCredentials` sends back each `Origin` without exposing a session.
- **Cross-site cookies (`SameSite=None`)**: allow only your partners' origins, from a list that can change while the server runs. `allowedOrigin` takes a function returning the origins (or `'*'`) as they are now:

```ts
let partnerOrigins: string[] = await PartnerRegistry.origins();
setInterval(async () => (partnerOrigins = await PartnerRegistry.origins()), 60_000).unref();

initializeApplication({
  serverOptions: {
    port: 3000,
    cors: { enable: true, allowedCredentials: true, allowedOrigin: () => partnerOrigins },
  },
  controllers: [ApiController],
});
```

The function is called synchronously for each CORS request, so it should return a value kept up to date elsewhere, never look one up. A function that throws or returns something other than an origin or a list of them (a promise included) allows no origin and is logged; the request itself is still answered (CORS only decides what a browser may read). Every answer carries `Vary: Origin`.

### `initializeApplication(options)`

| Property        | Type                               | Description                    |
| --------------- | ---------------------------------- | ------------------------------ |
| `serverOptions` | `AladoServerOptions`               | Server configuration           |
| `controllers`   | `AnyClass[] \| ControllerConfig[]` | Controller classes to register |

### `AladoServerOptions`

| Property              | Type                                         | Default                                                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`                | `number`                                     | — (required)                                                     | HTTP port: a whole number from 0 to 65535 (`0` picks a free port). Anything else, `NaN` included, throws at startup                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `appId`               | `string`                                     | —                                                                | App identifier for multi-app setups                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `cors`                | `CorsOptions`                                | `{ enable: false }`                                              | `enable`, `allowedOrigin` (one origin, a list, or `'*'` alone or in the list for any origin; default `'*'`; an origin is `scheme://host[:port]` in lower case without a path or trailing slash, as browsers send it, and anything else is refused at startup), `allowedHeaders` (request headers browsers may send; default `['Content-Type', 'Authorization']`, `[]` for none), `exposeHeaders`, `allowedCredentials`, `maxAge`. Under `'*'` a browser gets `Access-Control-Allow-Origin: *`; with `allowedCredentials` it gets its own `Origin` back instead (browsers refuse `*` with credentials), so any site can make credentialed requests and read the answers: list the origins when cookies carry the session. A request without `Origin` (server to server) is never refused by CORS. `allowedOrigin` can also be a function returning any of these (`CorsOriginList`), called for each CORS request; see [CORS for many partners](#cors-for-many-partners) |
| `logger`              | `AladoServerLogger`                          | `console`                                                        | `{ log, error }`. Internal errors (5xx) are always logged, client errors (4xx) only with `verbose: true`. Methods may be sync or async. If the logger itself fails (throws, or its promise rejects), both errors go to `console.error` and the request is still answered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `ssl`                 | `SecureContextOptions`                       | —                                                                | TLS/HTTPS options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `maxBodySizeBytes`    | `number`                                     | `1048576` (1 MB)                                                 | Larger request bodies get `413 Content Too Large` and the connection is closed. `0` removes the limit. A route can set its own (`maxBodySizeBytes` in its options), which replaces this one for that route. Bodies read as text (JSON, XML, urlencoded, plain text) and multipart text fields are also refused past about 512 MB, the longest string V8 can build                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `trustProxy`          | `boolean \| number`                          | `false`                                                          | Source of `request.ip`. `false`: the socket address (`X-Forwarded-For` is ignored, since clients can set it). `true`: the left-most `X-Forwarded-For` address. A number: how many proxies in front of the app to trust, e.g. `1` behind a single load balancer. `request.ip` is always an IP address: header entries that are not one are never used (the socket address is the fallback), and a port written by a proxy is dropped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `caseSensitiveRoutes` | `boolean`                                    | `true`                                                           | Whether `/Admin` and `/admin` are different paths. Case-insensitive matching lets requests slip past a reverse proxy that blocks paths by exact match, so turn it off only if clients rely on it. A trailing slash and repeated slashes are always ignored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `parsing`             | `ParsingOptions`                             | `{ maxFilesPerField: 1, maxParts: 1000, repeatedFiles: 'last' }` | `maxFilesPerField`: files one multipart field name may carry (default **1**, a second one is refused with 400; `0` for no limit). `maxParts`: parts one multipart body may hold, fields and files together (default **1000**, more is refused with 400; `0` for no limit). `repeatedFiles`: when more are allowed, the last file (`'last'`) or an array of all of them (`'array'`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `handlerTimeoutMs`    | `number`                                     | `60000` (60 s)                                                   | How long a handler may take to answer, in milliseconds. A slower one gets `503 Service Unavailable`, the connection is closed and the timeout is logged. `0` removes the limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `bodyIdleTimeoutMs`   | `number`                                     | `30000` (30 s)                                                   | How long reading a request body may wait for its next part, in milliseconds. A body that stops arriving gets `408 Request body timeout` and the connection is closed; a slow but steady upload is not cut off. `0` removes the limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `stopTimeoutMs`       | `number`                                     | `60000` (60 s), or `handlerTimeoutMs` when longer                | How long `stop()` waits for running requests and open streams, in milliseconds; then their connections are closed. `0` removes the limit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `validationErrors`    | `'first' \| 'all'`                           | `'first'`                                                        | What a request that fails validation is told: the first refused field, or [all of them](#validation-errors)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `compression`         | `boolean \| { threshold, encodings }`        | `false`                                                          | [Compresses](#compression) text, JSON and XML answers for clients that accept it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `headers`             | `Record<string, string>`                     | —                                                                | Headers added to every response, errors included. Checked at startup: a value that is not a string, or a name or value Node refuses (a line break, a space in a name), throws an error naming the header                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `securityHeaders`     | `boolean \| Record<string, string \| false>` | none                                                             | `true` adds HSTS, `Referrer-Policy`, `X-Frame-Options` and CSP `frame-ancestors` to every response; an object changes that set (`false` leaves a header out). `headers` and handlers win over it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `hooks`               | `Hooks`                                      | none                                                             | Functions run for every request at fixed points: `onRequest`, `beforeHandler`, `beforeSend`, `onFinished`, each one function or a list; see [Hooks](#hooks)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `rateLimit`           | `RateLimit`                                  | none                                                             | `{ requests, windowMs, perEndpoint? }`: requests one IP address may make per window, over it `429`; see [Rate Limiting](#rate-limiting)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Response headers.** Every response carries `X-Content-Type-Options: nosniff`, so a browser never guesses a type from the bytes of a JSON or text response. A value set by a handler, or in the `headers` server option (headers added to every response), replaces it. `headers` is checked when the server is created (before 3.9.14 a value with a line break was accepted, and then every response failed to be written: clients saw their connection reset).

**Security headers.** `securityHeaders: true` adds a preset suited to an API to every response, errors included: `Strict-Transport-Security: max-age=31536000; includeSubDomains` (browsers ignore it over plain HTTP, so it is safe behind a TLS proxy), `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`. An object changes the preset: a string replaces or adds a header, `false` leaves one out, names in any letter case. A header of the same name in `headers` or set by a handler wins. The default is none, as before 3.9.4. A fuller Content-Security-Policy depends on what a page loads, and `Cache-Control: no-store` on what may be cached, so both are left to the application (`headers`, or the handler's response).

```ts
serverOptions: {
  securityHeaders: { 'Strict-Transport-Security': false, 'Permissions-Policy': 'camera=()' },
}
```

**Timeouts.** A handler has 60 seconds to answer by default (`handlerTimeoutMs`); a slower one gets `503`, so a handler that never answers cannot hold its connection and memory for good. Before 3.9.2 there was no limit: set `handlerTimeoutMs: 0` to keep that, or a larger value for routes that legitimately take longer (reports, exports). The limit covers the time until the handler returns its response; a stream body it returns is sent after that without a limit. Whatever the handler does after the timeout is ignored; it is not cancelled, so make slow work cancellable where it matters. A body that stops arriving is refused after 30 seconds without data (`bodyIdleTimeoutMs`, `0` for no limit) with `408`, so a client that sends half an upload and stalls does not hold the buffered part for long; the timer restarts with every chunk. Both limits are kept by one coarse timer per server rather than a timer per request (since 3.9.18; a timer per request cost up to 20% of a small route): it ticks every twentieth of the limit, from 5 ms to 1 s, so a timeout fires between the limit and the limit plus one tick (60 to 61 s by default), never earlier. The total time a client gets to send a request is Node's: `requestTimeout` (300 s), `headersTimeout` (60 s) and `keepAliveTimeout` (5 s) can be changed through `serverOptions`, e.g. `serverOptions: { requestTimeout: 30_000 }`.

### `Request`

The object received in every route handler ([`TypedRequest`](#typed-requests) has the types of the declared parts):

| Property       | Type                           | Description                                                                          |
| -------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| `request`      | `IncomingMessage`              | Raw Node.js request                                                                  |
| `ip`           | `string`                       | Client IP address                                                                    |
| `method`       | `string`                       | HTTP method                                                                          |
| `url`          | `string`                       | Request URL                                                                          |
| `headers`      | `IncomingHttpHeaders`          | Request headers                                                                      |
| `path`         | `Record<string, string>`       | Path parameters                                                                      |
| `query`        | `Record<string, any>`          | Query parameters                                                                     |
| `body`         | `Record<string, any>`          | Request body (POST/PUT/PATCH only)                                                   |
| `rawBody`      | `string`                       | Unparsed body string                                                                 |
| `rawBodyBytes` | `Buffer`                       | The exact bytes of a body with a binary `Content-Type`                               |
| `files`        | `Record<string, UploadedFile>` | Uploaded files: `{ stream, size, mimetype, filename }`                               |
| `auth`         | `Record<string, any>`          | Auth handler output                                                                  |
| `route`        | `{ method, path }`             | The route that answers, `path` as registered (`/users/:id`)                          |
| `state`        | `Record<string, any>`          | Empty for every request; for [hooks](#hooks) and the handler to pass values on       |
| `signal`       | `AbortSignal`                  | Aborted when nobody waits for the answer any more: see [Cancellation](#cancellation) |

Query strings, urlencoded bodies and multipart text fields are read the same way: a key sent more than once, or as `key[]`, gives an array of every value in order (checkboxes, multi-selects); a single key gives a string, or an array of one when the field is declared with `validate.array()`. A field declared with `validate.string()` therefore refuses a repeated value instead of keeping one of them. Form fields sent empty are kept as `''`; empty query values are skipped.

Text bodies are read as UTF-8. A body with a binary `Content-Type` (`application/octet-stream`, `image/*`, `audio/*`, `video/*`, `font/*`, `application/pdf`, `application/zip`, `application/gzip`, tar, 7z, rar, Office and OpenDocument files, wasm, parquet, avro, protobuf, msgpack, cbor) is not text: it is given as its exact bytes in `rawBodyBytes` (a `Buffer`), with `body` left `{}` (the bytes too with `body: Buffer`) and `rawBody` unset. The route needs `rawBody: true` (or body fields) to read it, as for any body. A compressed body (`Content-Encoding` other than `identity`) gets `415 Unsupported Content-Encoding`, and a text body declaring a charset other than UTF-8 gets `415 Unsupported charset`.

`body` is missing only when the request has no body: an empty body without a `Content-Type`. An empty `text/plain` (or other text) body is `''`, an empty JSON, XML, urlencoded or multipart body `{}`, and a JSON body of `false`, `0`, `""` or `null` is that value.

### `Response<T>`

The object your handler must return:

| Property     | Type                     | Required | Description                                     |
| ------------ | ------------------------ | -------- | ----------------------------------------------- |
| `statusCode` | `number`                 | required | HTTP status code                                |
| `headers`    | `Record<string, string>` | —        | Response headers                                |
| `body`       | `T`                      | —        | Response body — object, string, or `ReadStream` |

---

## License

MIT © [Data Bikers Limited](https://databikers.com)
