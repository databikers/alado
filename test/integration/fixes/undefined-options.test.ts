import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions } from '../../helpers/http';

describe('server options that are present but undefined', () => {
  it('count as left out, also inside cors', () => {
    assert.doesNotThrow(
      () =>
        new AladoServer(
          baseOptions('fix-undefined-options', {
            verbose: undefined,
            maxBodySizeBytes: undefined,
            handlerTimeoutMs: undefined,
            cors: {
              enable: true,
              maxAge: undefined,
              allowedCredentials: undefined,
              allowedHeaders: undefined,
              exposeHeaders: undefined,
            },
          }),
        ),
    );
  });

  it('allowedOrigin is the exception: its default allows every origin', () => {
    assert.throws(
      () => new AladoServer(baseOptions('fix-undefined-origin', { cors: { enable: true, allowedOrigin: undefined } })),
      /allowedOrigin/,
    );
  });

  it('a value of the wrong type is still refused', () => {
    assert.throws(() => new AladoServer(baseOptions('fix-null-option', { verbose: null as any })), /verbose/);
    assert.throws(() => new AladoServer(baseOptions('fix-nan-option', { maxBodySizeBytes: NaN })), /maxBodySizeBytes/);
  });
});
