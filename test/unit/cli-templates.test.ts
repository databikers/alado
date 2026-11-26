import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dtoSource } from '../../src/cli/dto-template';
import { controllerSource, idDtoSource, modulesIndexSource } from '../../src/cli/project-template';
import { parseProperties } from '../../src/cli/properties';
import { InitializeApplicationOptions } from '../../src';

describe('cli DTO source', () => {
  it('gives every property one validator, required with "!"', () => {
    const source = dtoSource('CreateUserDto', parseProperties('name!,email,age:integer,role:enum:admin/user'));
    assert.match(source, /^import \{ validate, validateProperty \} from 'alado';/);
    assert.match(source, /export class CreateUserDto \{/);
    assert.match(source, /handler: validate\.string\(\)\.required\(\)\.build\(\),/);
    assert.match(source, /handler: validate\.string\(\)\.email\(\)\.build\(\),/);
    assert.match(source, /handler: validate\.number\(\)\.integer\(\)\.build\(\),/);
    assert.match(source, /handler: validate\.string\(\)\.enum\('admin', 'user'\)\.build\(\),/);
    assert.match(source, /role: 'admin' \| 'user' = 'admin';/);
    assert.doesNotMatch(source, /isDate|documentProperty/);
  });

  it('writes a date as an ISO string that has to exist, and a timestamp as Date.now()', () => {
    const source = dtoSource('EventDto', parseProperties('createdAt!,timestamp'));
    assert.match(source, /import \{ documentProperty, validate, validateProperty \} from 'alado';/);
    assert.match(source, /function isDate\(value: string\): boolean/);
    assert.match(source, /validate\.string\(\)\.regex\(isoDate\)\.custom\(isDate\)\.required\(\)\.build\(\)/);
    assert.match(source, /@documentProperty\(\{ schema: \{ format: 'date-time' \} \}\)/);
    assert.match(source, /createdAt: string = new Date\(\)\.toISOString\(\);/);
    assert.match(source, /timestamp: number = Date\.now\(\);/);
  });

  it('writes an empty class without imports', () => {
    assert.equal(dtoSource('EmptyDto', []), 'export class EmptyDto {}\n');
  });
});

describe('cli module sources', () => {
  it('gives a module its CRUD routes, the ones with an id validated by its path DTO', () => {
    const source = controllerSource('user-profile');
    for (const route of [
      "@get('/user-profile'",
      "@get('/user-profile/:id'",
      "@query('/user-profile/:id'",
      "@post('/user-profile'",
      "@put('/user-profile/:id'",
      "@patch('/user-profile/:id'",
      "@del('/user-profile/:id'",
    ]) {
      assert.ok(source.includes(route), route);
    }
    assert.equal(source.match(/@defineRequest\(\{ path: UserProfileIdDto \}\)/g)?.length, 5);
    assert.equal(source.match(/throw new HttpError\(501, 'Not implemented'\);/g)?.length, 7);
    assert.match(source, /export class UserProfileController \{/);
  });

  it('validates the id by the chosen type', () => {
    assert.match(idDtoSource('user', 'uuid'), /validate\.string\(\)\.uuid\(\)\.required\(\)\.build\(\)/);
    assert.match(idDtoSource('user', 'objectId'), /validate\.string\(\)\.objectId\(\)\.required\(\)\.build\(\)/);
    assert.match(idDtoSource('user', 'integer'), /validate\.number\(\)\.integer\(\)\.positive\(\)\.required\(\)/);
  });

  it('lists the controllers of every module', () => {
    const source = modulesIndexSource([
      'user',
      'order-item',
    ]);
    assert.match(source, /import \{ OrderItemController \} from '\.\/order-item';/);
    assert.match(
      source,
      /export const controllers: InitializeApplicationOptions\['controllers'\] = \[\n {2}OrderItemController,\n {2}UserController,\n\];/,
    );
  });

  it('types the list of controllers, so a project without modules compiles', () => {
    const source = modulesIndexSource([]);
    assert.match(source, /^\/\/ .*\nimport \{ InitializeApplicationOptions \} from 'alado';\n/);
    assert.match(source, /export const controllers: InitializeApplicationOptions\['controllers'\] = \[\];/);
    // the type the generated file imports is exported by alado, and an empty list is one
    const controllers: InitializeApplicationOptions['controllers'] = [];
    assert.deepEqual(controllers, []);
  });
});
