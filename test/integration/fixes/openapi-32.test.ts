import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  defineRequest,
  defineResponse,
  documentProperty,
  fileUploadProperty,
  initializeApplication,
  post,
  query,
  validate,
  validateProperty,
} from '../../../src';
import { jsonSchema } from '../../../src/helpers';
import { baseOptions, close, listen, send } from '../../helpers/http';

const error = { statusCode: 400, message: 'x' };

class SearchDto {
  @validateProperty(validate.string().nullable().build())
  text: string;

  @validateProperty(validate.number().positive().max(10).build())
  score: number;

  @validateProperty(
    validate
      .array()
      .items(
        validate
          .object()
          .shape({ nullable: validate.string().enum('a', 'b').nullable().build() })
          .build(),
      )
      .build(),
  )
  tags: object[];

  @validateProperty({ handler: () => true, error })
  @documentProperty({ schema: { $ref: '#/components/schemas/Error', nullable: true } })
  other: object;
}
class FilesDto {
  @fileUploadProperty({
    mimetypes: ['image/png'],
    maxSize: 1,
    required: true,
    mimetypeError: error,
    maxSizeError: error,
    requiredError: error,
  })
  photo: string;
}

describe('the OpenAPI document', () => {
  it('is 3.2.0 with a query operation, in the schema dialect of that version', async () => {
    const appId = 'fix-openapi-32';
    class C {
      @query('/search', { appId })
      @defineRequest({ body: SearchDto })
      @defineResponse({ statusCode: 200, body: { next: null, when: { type: 'string', nullable: true } } })
      search() {
        return { statusCode: 200, body: {} };
      }

      @post('/upload', { appId })
      @defineRequest({ files: FilesDto })
      upload() {
        return { statusCode: 200, body: {} };
      }
    }
    const app = initializeApplication({
      serverOptions: baseOptions(appId, {
        openApiDoc: { enable: true, route: '/docs', info: { title: 't', version: '1' } },
      }),
      controllers: [C],
    });
    const port = await listen(app);
    try {
      const doc = (await send(port, { path: '/docs/swagger.json' })).json();
      assert.equal(doc.openapi, '3.2.0');
      const { properties } = doc.paths['/search'].query.requestBody.content['application/json'].schema;
      assert.deepEqual(properties.text, {
        type: [
          'string',
          'null',
        ],
      });
      assert.deepEqual(properties.score, { type: 'number', exclusiveMinimum: 0, maximum: 10 });
      // a property that is called "nullable" is not the keyword
      assert.deepEqual(properties.tags.items.properties, {
        nullable: {
          type: [
            'string',
            'null',
          ],
          enum: [
            'a',
            'b',
            null,
          ],
        },
      });
      assert.deepEqual(properties.other, {
        anyOf: [
          { $ref: '#/components/schemas/Error' },
          { type: 'null' },
        ],
      });
      assert.deepEqual(doc.components.schemas.QuerySearch200.properties, {
        next: {},
        when: {
          type: [
            'string',
            'null',
          ],
        },
      });
      const form = doc.paths['/upload'].post.requestBody.content['multipart/form-data'].schema;
      assert.deepEqual(form.properties.photo, {
        type: 'string',
        format: 'binary',
        contentMediaType: 'application/octet-stream',
      });
    } finally {
      await close(app);
    }
  });

  it('converts every keyword that changed, and nothing in a schema that is converted', () => {
    const old = {
      type: 'object',
      additionalProperties: { type: 'integer', maximum: 5, exclusiveMaximum: true, nullable: true },
      not: [{ type: 'string', nullable: true }],
      allOf: [{ minimum: 1, exclusiveMinimum: false }],
      nullable: false,
    };
    const before = structuredClone(old);
    const converted = {
      type: 'object',
      additionalProperties: {
        type: [
          'integer',
          'null',
        ],
        exclusiveMaximum: 5,
      },
      not: {
        anyOf: [
          {
            type: [
              'string',
              'null',
            ],
          },
        ],
      },
      allOf: [{ minimum: 1 }],
    };
    assert.deepEqual(jsonSchema(old), converted);
    assert.deepEqual(old, before, 'the source is not changed');
    assert.deepEqual(jsonSchema(converted), converted);
    assert.deepEqual(jsonSchema({ type: 'object', additionalProperties: true }), {
      type: 'object',
      additionalProperties: true,
    });
  });
});
