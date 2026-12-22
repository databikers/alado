import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { get, post } from '../../../src';

describe('options of the HTTP decorators', () => {
  it('a name that is not an option is refused, and disable only takes a boolean', () => {
    assert.throws(() => get('/a', { disabled: true } as any), /Route GET \/a: "disabled" is not an option/);
    assert.throws(() => post('/a', { hidden: true } as any), /"hidden" is not an option.*isHidden/);
    assert.throws(() => get('/a', { disable: 'true' } as any), /disable should be a boolean, got "true"/);
  });

  it('every documented option is accepted', () => {
    assert.doesNotThrow(() =>
      get('/a', {
        appId: 'x',
        title: 't',
        description: 'd',
        isHidden: false,
        disable: undefined,
        tags: ['A'],
        rawBody: true,
        maxBodySizeBytes: 10,
      }),
    );
  });
});
