import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../../src';
import { schemaOfValidator } from '../../src/helpers/validate/built-in/validator-schema';

const schema = (fn: unknown) => schemaOfValidator(fn);

describe('validator schema: types and formats', () => {
  it('describes the type entry points', () => {
    assert.deepEqual(schema(validate.string().build()), { type: 'string' });
    assert.deepEqual(schema(validate.number().build()), { type: 'number' });
    assert.deepEqual(schema(validate.number().integer().build()), { type: 'integer' });
    assert.deepEqual(schema(validate.bigint().build()), { type: 'integer' });
    assert.deepEqual(schema(validate.boolean().buildSync()), { type: 'boolean' });
    assert.deepEqual(schema(validate.array().build()), { type: 'array' });
    assert.deepEqual(schema(validate.object().build()), { type: 'object' });
  });

  it('describes formats and nullable', () => {
    assert.deepEqual(schema(validate.string().email().build()), { type: 'string', format: 'email' });
    assert.deepEqual(schema(validate.string().uuid().build()), { type: 'string', format: 'uuid' });
    assert.deepEqual(schema(validate.string().url().build()), { type: 'string', format: 'uri' });
    assert.deepEqual(schema(validate.string().objectId().build()), { type: 'string', pattern: '^[0-9a-fA-F]{24}$' });
    assert.deepEqual(schema(validate.string().nullable().build()), { type: 'string', nullable: true });
  });

  it('gives nothing for a function that is not a built validator', () => {
    assert.equal(
      schema(() => true),
      undefined,
    );
    assert.equal(schema(undefined), undefined);
  });
});

describe('validator schema: bounds', () => {
  it('bounds a string length, whatever the order of the chain', () => {
    assert.deepEqual(schema(validate.string().min(3).max(20).build()), { type: 'string', minLength: 3, maxLength: 20 });
    assert.deepEqual(
      schema(
        validate
          .custom(() => true)
          .min(3)
          .string()
          .build(),
      ),
      { type: 'string', minLength: 3 },
    );
    assert.deepEqual(schema(validate.string().length(8).build()), { type: 'string', minLength: 8, maxLength: 8 });
  });

  it('bounds a number, keeping the tighter bound', () => {
    assert.deepEqual(schema(validate.number().min(18).max(120).build()), { type: 'number', minimum: 18, maximum: 120 });
    assert.deepEqual(schema(validate.number().positive().build()), {
      type: 'number',
      minimum: 0,
      exclusiveMinimum: true,
    });
    assert.deepEqual(schema(validate.number().integer().positive().min(5).build()), { type: 'integer', minimum: 5 });
    assert.deepEqual(schema(validate.number().negative().max(-3).build()), { type: 'number', maximum: -3 });
  });

  it('leaves bounds out when the type is unknown', () => {
    assert.deepEqual(
      schema(
        validate
          .custom(() => true)
          .min(1)
          .build(),
      ),
      {},
    );
  });
});

describe('validator schema: patterns and enums', () => {
  it('keeps patterns OpenAPI can express, one in pattern and the others in allOf', () => {
    assert.deepEqual(
      schema(
        validate
          .string()
          .regex(/^[a-z]+$/g)
          .build(),
      ),
      { type: 'string', pattern: '^[a-z]+$' },
    );
    assert.deepEqual(
      schema(
        validate
          .string()
          .regex(/^[a-z]+$/i)
          .build(),
      ),
      { type: 'string' },
    );
    assert.deepEqual(schema(validate.string().regex(/^a/).regex(/b$/).build()), {
      type: 'string',
      pattern: '^a',
      allOf: [{ pattern: 'b$' }],
    });
  });

  it('lists enum values, the common ones when enum() is used twice', () => {
    assert.deepEqual(schema(validate.string().enum('a', 'b').nullable().build()), {
      type: 'string',
      enum: [
        'a',
        'b',
        null,
      ],
      nullable: true,
    });
    assert.deepEqual(schema(validate.string().enum('admin', 'user').build()), {
      type: 'string',
      enum: [
        'admin',
        'user',
      ],
    });
    assert.deepEqual(schema(validate.string().enum('a', 'b', 'c').enum('b', 'c', 'd').build()).enum, [
      'b',
      'c',
    ]);
    assert.equal(
      schema(
        validate
          .custom(() => true)
          .enum<unknown>({}, 1)
          .build(),
      ).enum,
      undefined,
    );
  });
});

describe('validator schema: arrays and objects', () => {
  it('describes items with their own validator', () => {
    assert.deepEqual(schema(validate.array().items(validate.string().email().build()).minItems(1).unique().build()), {
      type: 'array',
      items: { type: 'string', format: 'email' },
      minItems: 1,
      uniqueItems: true,
    });
    assert.deepEqual(
      schema(
        validate
          .array()
          .items(() => true)
          .build(),
      ),
      { type: 'array', items: {} },
    );
  });

  it('describes a shape, its required keys and unknown keys', () => {
    const address = validate
      .object()
      .shape({
        city: validate.string().required().buildSync(),
        zip: validate.string().length(5).buildSync(),
        note: () => true,
      })
      .maxKeys(3)
      .build();
    assert.deepEqual(schema(address), {
      type: 'object',
      properties: {
        city: { type: 'string' },
        zip: { type: 'string', minLength: 5, maxLength: 5 },
        note: {},
      },
      required: ['city'],
      additionalProperties: false,
      maxProperties: 3,
    });
    const open = schema(validate.object().shape({ a: validate.string().build() }, { allowUnknownKeys: true }).build());
    assert.equal(open.additionalProperties, undefined);
  });

  it('describes or() and xor() key groups', () => {
    assert.deepEqual(schema(validate.object().or('email', 'phone').xor('a', 'b').build()), {
      type: 'object',
      allOf: [
        {
          anyOf: [
            { required: ['email'] },
            { required: ['phone'] },
          ],
        },
        {
          oneOf: [
            { required: ['a'] },
            { required: ['b'] },
          ],
        },
      ],
    });
  });
});

describe('validator schema: copies', () => {
  it('cannot be changed through the returned schema, and one chain builds twice the same', () => {
    const chain = validate.string().enum('a', 'b');
    const fn = chain.build();
    schema(fn).enum.push('c');
    assert.deepEqual(schema(fn).enum, [
      'a',
      'b',
    ]);
    assert.deepEqual(schema(chain.buildSync()), schema(fn));
  });
});
