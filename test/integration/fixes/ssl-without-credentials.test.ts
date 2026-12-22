import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer } from '../../../src';
import { baseOptions } from '../../helpers/http';

describe('ssl with credentials that are not set', () => {
  it('is refused at startup', () => {
    const start = (ssl: any) => () => new AladoServer(baseOptions('fix-ssl-empty', { ssl }));
    assert.throws(start({ key: undefined, cert: undefined }), /ssl\.key is undefined: HTTPS needs key and cert/);
    assert.throws(start({ pfx: '' }), /ssl\.pfx is ""/);
    assert.doesNotThrow(start({}));
    assert.doesNotThrow(start(undefined));
  });
});
