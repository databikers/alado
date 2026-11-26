import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { camelCase, kebabCase, nameList, pascalCase } from '../../src/cli/names';
import { inferType, parseProperties, parseProperty } from '../../src/cli/properties';

describe('cli names', () => {
  it('converts between kebab, pascal and camel case', () => {
    for (const name of [
      'user-profile',
      'user_profile',
      'userProfile',
      'UserProfile',
    ]) {
      assert.equal(kebabCase(name), 'user-profile', name);
      assert.equal(pascalCase(name), 'UserProfile', name);
      assert.equal(camelCase(name), 'userProfile', name);
    }
  });

  it('refuses names that cannot be a file or a class', () => {
    for (const name of [
      '1user',
      'user profile',
      'user--profile',
      '../user',
      '',
    ]) {
      assert.throws(() => kebabCase(name), /not a valid name/, name);
    }
  });

  it('reads a comma-separated list without empty items and repeats', () => {
    assert.deepEqual(nameList('user, session,,User'), [
      'user',
      'session',
    ]);
    assert.deepEqual(nameList(undefined), []);
  });
});

describe('cli properties', () => {
  it('reads name, type and required', () => {
    assert.deepEqual(parseProperty('age:integer!'), {
      name: 'age',
      type: 'integer',
      required: true,
      values: [],
      inferred: false,
    });
    assert.equal(parseProperty('age!:integer').required, true);
    assert.equal(parseProperty('age:integer').required, false);
    assert.deepEqual(parseProperty('role:enum:admin/user').values, [
      'admin',
      'user',
    ]);
    const tags = parseProperty('tags:array:enum:a/b');
    assert.equal(tags.type, 'array');
    assert.equal(tags.items?.type, 'enum');
    assert.deepEqual(tags.items?.values, [
      'a',
      'b',
    ]);
  });

  it('takes the type from the name when none is given', () => {
    assert.equal(inferType('email'), 'email');
    assert.equal(inferType('backupEmail'), 'email');
    assert.equal(inferType('createdAt'), 'date');
    assert.equal(inferType('birthDate'), 'date');
    assert.equal(inferType('timestamp'), 'timestamp');
    assert.equal(inferType('isActive'), 'boolean');
    assert.equal(inferType('homepageUrl'), 'url');
    assert.equal(inferType('name'), 'string');
    assert.equal(inferType('island'), 'string');
    const email = parseProperty('email!');
    assert.equal(email.inferred, true);
    assert.equal(email.required, true);
  });

  it('refuses an unknown type, an enum without values and a name given twice', () => {
    assert.throws(() => parseProperty('age:int'), /unknown type "int"/);
    assert.throws(() => parseProperty('role:enum:'), /enum values/);
    assert.throws(() => parseProperties('name,email,name:string'), /"name" is given twice/);
    assert.deepEqual(parseProperties(''), []);
  });
});
