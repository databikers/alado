import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAladoOptions, distinguishControllerBuildStrategy, validateContext } from '../../src/helpers';

const valid = () =>
  ({
    port: 3000,
    cors: { enable: false },
    openApiDoc: { enable: false },
  }) as any;

describe('validateAladoOptions', () => {
  it('accepts a minimal config', () => {
    assert.doesNotThrow(() => validateAladoOptions(valid()));
  });

  it('accepts port 0 (ephemeral)', () => {
    assert.doesNotThrow(() => validateAladoOptions({ ...valid(), port: 0 }));
  });

  for (const port of [
    '3000',
    -1,
    65536,
    1.5,
    NaN,
    Infinity,
    -Infinity,
  ]) {
    it(`rejects port ${typeof port === 'number' ? String(port) : JSON.stringify(port)}`, () => {
      assert.throws(() => validateAladoOptions({ ...valid(), port }), /AladoServerOptions\.port should be/);
    });
  }

  it('requires cors.enable to be boolean', () => {
    assert.throws(() => validateAladoOptions({ ...valid(), cors: {} }), /cors\.enable/);
  });

  it('validates cors fields only when enabled', () => {
    assert.doesNotThrow(() => validateAladoOptions({ ...valid(), cors: { enable: false, allowedOrigin: 1 } }));
    assert.throws(
      () => validateAladoOptions({ ...valid(), cors: { enable: true, allowedOrigin: 1 } }),
      /allowedOrigin/,
    );
  });

  it('accepts allowedOrigin as a list of non-empty strings', () => {
    assert.doesNotThrow(() =>
      validateAladoOptions({
        ...valid(),
        cors: {
          enable: true,
          allowedOrigin: [
            'https://a.com',
            'https://b.com',
          ],
        },
      }),
    );
    assert.throws(() =>
      validateAladoOptions({
        ...valid(),
        cors: {
          enable: true,
          allowedOrigin: [
            'ok',
            '',
          ],
        },
      }),
    );
  });

  it('rejects non-array allowedHeaders / exposeHeaders', () => {
    assert.throws(() => validateAladoOptions({ ...valid(), cors: { enable: true, allowedHeaders: 'x' } }));
    assert.throws(() => validateAladoOptions({ ...valid(), cors: { enable: true, exposeHeaders: [1] } }));
  });

  it('accepts allowedCredentials with a wildcard, a default or an explicit allowedOrigin', () => {
    for (const allowedOrigin of [
      undefined,
      '*',
      [
        'https://a.com',
        '*',
      ],
      'https://a.com',
    ]) {
      assert.doesNotThrow(() =>
        validateAladoOptions({
          ...valid(),
          cors: { enable: true, ...(allowedOrigin === undefined ? {} : { allowedOrigin }), allowedCredentials: true },
        }),
      );
    }
  });

  it('rejects numbers that are not finite for maxBodySizeBytes and cors.maxAge', () => {
    for (const value of [
      NaN,
      Infinity,
    ]) {
      assert.throws(() => validateAladoOptions({ ...valid(), maxBodySizeBytes: value }), /maxBodySizeBytes/);
      assert.throws(() => validateAladoOptions({ ...valid(), cors: { enable: true, maxAge: value } }), /maxAge/);
    }
    assert.doesNotThrow(() => validateAladoOptions({ ...valid(), maxBodySizeBytes: 0 }));
  });

  it('rejects an allowedOrigin that no browser could send', () => {
    for (const allowedOrigin of [
      'https://app.example.com/',
      'https://app.example.com/path',
      'https://App.Example.com',
      'app.example.com',
      'https://app.example.com:443',
      [
        'https://ok.example.com',
        'https://bad.example.com/',
      ],
    ]) {
      assert.throws(
        () => validateAladoOptions({ ...valid(), cors: { enable: true, allowedOrigin } }),
        /is not an origin: use scheme:\/\/host\[:port\]/,
        String(allowedOrigin),
      );
    }
    assert.throws(
      () => validateAladoOptions({ ...valid(), cors: { enable: true, allowedOrigin: 'https://app.example.com/' } }),
      /\("https:\/\/app\.example\.com"\)/,
    );
    for (const allowedOrigin of [
      '*',
      'null',
      'https://app.example.com',
      'http://localhost:3000',
      'capacitor://localhost',
      [
        'https://a.example.com',
        '*',
        'null',
      ],
    ]) {
      assert.doesNotThrow(() => validateAladoOptions({ ...valid(), cors: { enable: true, allowedOrigin } }));
    }
  });

  it('rejects negative cors.maxAge', () => {
    assert.throws(() => validateAladoOptions({ ...valid(), cors: { enable: true, maxAge: -1 } }), /maxAge/);
  });

  it('requires route and info when openApiDoc is enabled', () => {
    assert.throws(() => validateAladoOptions({ ...valid(), openApiDoc: { enable: true, info: {} } }), /route/);
    assert.throws(() => validateAladoOptions({ ...valid(), openApiDoc: { enable: true, route: '/docs' } }), /info/);
    assert.throws(() =>
      validateAladoOptions({ ...valid(), openApiDoc: { enable: true, route: '/docs', info: { title: 1 } } }),
    );
  });

  it('accepts headers of valid names and string values', () => {
    assert.doesNotThrow(() =>
      validateAladoOptions({ ...valid(), headers: { 'X-Api': '1', 'Cache-Control': 'no-store' } }),
    );
    assert.doesNotThrow(() => validateAladoOptions({ ...valid(), headers: {} }));
  });

  for (const [
    label,
    headers,
    message,
  ] of [
    [
      'a string',
      'x',
      /AladoServerOptions\.headers should be an object/,
    ],
    [
      'an array',
      ['X-Api: 1'],
      /AladoServerOptions\.headers should be an object/,
    ],
    [
      'null',
      null,
      /AladoServerOptions\.headers should be an object/,
    ],
    [
      'a number value',
      { 'X-Api': 1 },
      /AladoServerOptions\.headers\["X-Api"\] should be a string/,
    ],
    [
      'a line break in a value',
      { 'X-Bad': 'a\r\nInjected: 1' },
      /AladoServerOptions\.headers\["X-Bad"\]: Invalid character/,
    ],
    [
      'a space in a name',
      { 'X Bad': '1' },
      /AladoServerOptions\.headers\["X Bad"\]: Header name must be a valid HTTP token/,
    ],
  ] as [
    string,
    unknown,
    RegExp,
  ][]) {
    it(`rejects headers with ${label}`, () => {
      assert.throws(() => validateAladoOptions({ ...valid(), headers }), message);
    });
  }

  it('names openApiDoc in its errors', () => {
    assert.throws(
      () => validateAladoOptions({ ...valid(), openApiDoc: 'yes' }),
      /^Error: AladoServerOptions\.openApiDoc should be an object$/,
    );
    assert.throws(
      () => validateAladoOptions({ ...valid(), openApiDoc: {} }),
      /AladoServerOptions\.openApiDoc\.enable should be a boolean/,
    );
    assert.throws(
      () => validateAladoOptions({ ...valid(), openApiDoc: { enable: true, info: {} } }),
      /AladoServerOptions\.openApiDoc\.route should be a string/,
    );
    assert.throws(
      () => validateAladoOptions({ ...valid(), openApiDoc: { enable: true, route: '/docs' } }),
      /AladoServerOptions\.openApiDoc\.info should be an object/,
    );
  });

  for (const info of [
    null,
    [],
    ['My API'],
    'My API',
  ]) {
    it(`rejects openApiDoc.info ${JSON.stringify(info)}`, () => {
      assert.throws(
        () => validateAladoOptions({ ...valid(), openApiDoc: { enable: true, route: '/docs', info } }),
        /AladoServerOptions\.openApiDoc\.info should be an object/,
      );
    });
  }

  it('accepts openApiDoc.route "" (the docs at the root, as "/")', () => {
    assert.doesNotThrow(() =>
      validateAladoOptions({ ...valid(), openApiDoc: { enable: true, route: '', info: { title: 'x', version: '1' } } }),
    );
  });

  it('validates logger, verbose, maxBodySizeBytes', () => {
    assert.throws(() => validateAladoOptions({ ...valid(), logger: {} }), /logger\.log/);
    assert.throws(() => validateAladoOptions({ ...valid(), verbose: 'yes' }), /verbose/);
    assert.throws(() => validateAladoOptions({ ...valid(), maxBodySizeBytes: -1 }), /maxBodySizeBytes/);
  });
});

describe('distinguishControllerBuildStrategy', () => {
  class A {}
  it('class -> simple', () => {
    assert.equal(distinguishControllerBuildStrategy(A), 'simple');
  });
  it('{ controller, options } -> complex', () => {
    assert.equal(distinguishControllerBuildStrategy({ controller: A, options: [] }), 'complex');
  });
  it('rejects functions, missing options and instances', () => {
    assert.throws(() => distinguishControllerBuildStrategy(function F() {}));
    assert.throws(() => distinguishControllerBuildStrategy({ controller: A }));
    assert.throws(() => distinguishControllerBuildStrategy(new A()));
  });
});

describe('validateContext', () => {
  const ctx = () =>
    ({
      title: 'GET /x',
      options: { allowUnknownFields: false },
      request: {},
      response: { statusCode: 200, body: { ok: true } },
    }) as any;

  it('accepts a minimal context', () => {
    assert.doesNotThrow(() => validateContext(ctx()));
  });

  it('requires a string title', () => {
    assert.throws(() => validateContext({ ...ctx(), title: '' }), /title/);
    assert.throws(() => validateContext({ ...ctx(), title: 1 }), /title/);
  });

  it('requires a body unless the response is 204', () => {
    assert.throws(() => validateContext({ ...ctx(), response: { statusCode: 200 } }), /204/);
    assert.doesNotThrow(() => validateContext({ ...ctx(), response: { statusCode: 204 } }));
  });

  it('rejects an out-of-range response status', () => {
    assert.throws(() => validateContext({ ...ctx(), response: { statusCode: 99, body: {} } }));
    assert.throws(() => validateContext({ ...ctx(), response: { statusCode: 600, body: {} } }));
  });

  it('restricts auth.inputProperty to headers|path|query|body', () => {
    const auth = {
      inputProperty: 'cookies.sid',
      outputProperty: 'auth.user',
      handler: () => true,
      required: true,
      error: { statusCode: 401, message: 'Unauthorized' },
    };
    assert.throws(() => validateContext({ ...ctx(), auth }), /inputProperty/);
    assert.doesNotThrow(() => validateContext({ ...ctx(), auth: { ...auth, inputProperty: 'headers.authorization' } }));
  });

  it('restricts auth.outputProperty to auth.*', () => {
    const auth = {
      inputProperty: 'headers.authorization',
      outputProperty: 'body.user',
      handler: () => true,
      required: true,
      error: { statusCode: 401, message: 'Unauthorized' },
    };
    assert.throws(() => validateContext({ ...ctx(), auth }), /outputProperty/);
  });

  it('requires a validation handler and error on every property definition', () => {
    const bad = { ...ctx(), request: { body: { name: { validation: { required: true } } } } };
    assert.throws(() => validateContext(bad), /handler/);
    const noError = { ...ctx(), request: { body: { name: { validation: { handler: () => true } } } } };
    assert.throws(() => validateContext(noError), /error/);
  });

  it('rejects unknown OpenAPI schema keys', () => {
    const c = {
      ...ctx(),
      request: {
        body: {
          name: {
            validation: { handler: () => true, error: { statusCode: 400, message: 'bad' } },
            openApiDoc: { schema: { type: 'string', example: 'x' } },
          },
        },
      },
    };
    assert.throws(() => validateContext(c), /schema/);
  });

  it('requires mimetypes, positive maxSize and all three errors on file definitions', () => {
    const err = { statusCode: 400, message: 'bad' };
    const file = { mimetypes: ['image/png'], maxSize: 10, mimetypeError: err, maxSizeError: err, requiredError: err };
    assert.doesNotThrow(() => validateContext({ ...ctx(), request: { files: { avatar: file } } }));
    assert.throws(() => validateContext({ ...ctx(), request: { files: { avatar: { ...file, maxSize: 0 } } } }));
    assert.throws(
      () => validateContext({ ...ctx(), request: { files: { avatar: { ...file, mimetypes: 'image/png' as any } } } }),
      /mimetypes/,
    );
    assert.throws(() =>
      validateContext({ ...ctx(), request: { files: { avatar: { ...file, requiredError: undefined } } } }),
    );
  });
});
