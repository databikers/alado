import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AladoServer, accessControl, defineResponse, get, initializeApplication } from '../../../src';
import { baseOptions } from '../../helpers/http';

const context = (extra: object): any => ({
  title: 't',
  options: { allowUnknownFields: false, isHidden: true },
  request: {},
  response: { statusCode: 200, body: {} },
  ...extra,
});
const ok = () => ({ statusCode: 200, body: {} });

describe('an empty list of access-control rules', () => {
  it('is refused at startup, in a context and in the decorator', () => {
    const app = new AladoServer(baseOptions('fix-empty-access-control-1'));
    assert.throws(() => app.get('/a', context({ accessControl: [] }), ok), /empty list of rules: it would allow/);
    const appId = 'fix-empty-access-control-2';
    class Controller {
      @get('/a', { appId })
      @accessControl([])
      @defineResponse({ statusCode: 200, body: { a: 1 } })
      a() {
        return ok();
      }
    }
    assert.throws(
      () => initializeApplication({ serverOptions: baseOptions(appId), controllers: [Controller] }),
      /empty list of rules/,
    );
  });

  it('a route without rules is registered as before', () => {
    const app = new AladoServer(baseOptions('fix-empty-access-control-3'));
    assert.doesNotThrow(() => app.get('/a', context({}), ok));
    assert.doesNotThrow(() => app.get('/b', context({ accessControl: undefined }), ok));
  });
});
