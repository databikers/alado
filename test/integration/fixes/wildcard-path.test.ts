import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, get, initializeApplication } from '../../../src';
import { baseOptions } from '../../helpers/http';

describe('a route path with *', () => {
  it('is refused at startup where the * starts or ends a segment', () => {
    const app = new AladoServer(baseOptions('fix-wildcard-path-1'));
    for (const path of [
      '*',
      '/*',
      '/files/*',
      '/files/**',
      '/files/*rest',
      '/a/*/b',
      '/files*',
      '/:name*',
    ]) {
      assert.throws(() => app.get(path, { title: 'x' }, () => ({ statusCode: 200 })), {
        name: 'AladoConfigurationError',
        code: 'WILDCARD_PATH',
      });
    }
    assert.doesNotThrow(() => app.get('/c*d', { title: 'x' }, () => ({ statusCode: 200 })));
  });

  it('is named with its method when a decorator declares it', () => {
    const appId = 'fix-wildcard-path-2';
    class C {
      @get('/files/*', { appId })
      files() {
        return { statusCode: 200 };
      }
    }
    assert.throws(
      () => initializeApplication({ serverOptions: baseOptions(appId), controllers: [C] }),
      /Route GET \/files\/\*: alado has no wildcard routes/,
    );
  });
});
