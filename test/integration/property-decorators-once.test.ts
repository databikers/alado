import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AladoConfigurationError,
  defineRequest,
  defineResponse,
  documentProperty,
  fileUploadProperty,
  initializeApplication,
  post,
  transformProperty,
  validateProperty,
} from '../../src';
import { baseOptions, close, listen, sendJson } from '../helpers/http';

const json = { 'Content-Type': 'application/json' };
const ok = { statusCode: 200, headers: json, body: { ok: true } };
const isString = {
  required: true,
  handler: (v: unknown) => typeof v === 'string',
  error: { statusCode: 400, message: 'string' },
};
const isX = { required: true, handler: (v: unknown) => v === 'x', error: { statusCode: 400, message: 'x' } };
const file = {
  mimetypes: ['text/plain'],
  maxSize: 1024,
  required: true,
  mimetypeError: { statusCode: 400, message: 'type' },
  maxSizeError: { statusCode: 400, message: 'size' },
  requiredError: { statusCode: 400, message: 'required' },
};

function refused(pattern: RegExp, define: () => unknown) {
  assert.throws(define, (e: any) => {
    assert.ok(e instanceof AladoConfigurationError);
    assert.equal(e.code, 'DECORATOR_REPEATED');
    assert.match(e.message, pattern);
    return true;
  });
}

describe('property decorators applied once per property', () => {
  it('refuses two @validateProperty instead of keeping only one validator', () => {
    refused(/@validateProperty is applied more than once on .*\.name/, () => {
      class Dto {
        @validateProperty(isString)
        @validateProperty(isX)
        name: string = '';
      }
      return Dto;
    });
  });

  it('refuses two @transformProperty and two @documentProperty', () => {
    refused(/@transformProperty is applied more than once on .*\.name/, () => {
      class Dto {
        @validateProperty(isString)
        @transformProperty((v: string) => v.trim())
        @transformProperty((v: string) => v.toLowerCase())
        name: string = '';
      }
      return Dto;
    });
    refused(/@documentProperty is applied more than once on .*\.name/, () => {
      class Dto {
        @validateProperty(isString)
        @documentProperty({ schema: { type: 'string' } })
        @documentProperty({ schema: { type: 'number' } })
        name: string = '';
      }
      return Dto;
    });
  });

  it('refuses @fileUploadProperty together with a field decorator, in either order', () => {
    refused(/@fileUploadProperty and @validateProperty are both applied on .*\.avatar/, () => {
      class Dto {
        @fileUploadProperty(file)
        @validateProperty(isString)
        avatar: unknown;
      }
      return Dto;
    });
    refused(/@documentProperty and @fileUploadProperty are both applied on .*\.avatar/, () => {
      class Dto {
        @documentProperty({ schema: { type: 'string' } })
        @fileUploadProperty(file)
        avatar: unknown;
      }
      return Dto;
    });
  });

  it('keeps one decorator of each kind on a property, and a subclass may decorate it again', async () => {
    const appId = 'property-decorators-once';
    class Base {
      @validateProperty(isString)
      @transformProperty((v: string) => v.trim())
      @documentProperty({ schema: { type: 'string' } })
      name: string = '';
    }
    class Child extends Base {
      @validateProperty(isX)
      name: string = '';
    }
    class C {
      @post('/base', { appId })
      @defineRequest({ body: Base })
      @defineResponse(ok)
      async base() {
        return ok;
      }

      @post('/child', { appId })
      @defineRequest({ body: Child })
      @defineResponse(ok)
      async child() {
        return ok;
      }
    }
    const app = initializeApplication({ serverOptions: baseOptions(appId), controllers: [C] });
    const port = await listen(app);
    try {
      assert.equal((await sendJson(port, 'POST', '/base', { name: ' y ' })).status, 200);
      assert.equal((await sendJson(port, 'POST', '/base', { name: 1 })).status, 400);
      assert.equal((await sendJson(port, 'POST', '/child', { name: 'y' })).status, 400);
      assert.equal((await sendJson(port, 'POST', '/child', { name: 'x' })).status, 200);
    } finally {
      await close(app);
    }
  });
});
