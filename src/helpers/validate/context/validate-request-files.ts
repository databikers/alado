import { AladoServerError, RegisteredContext } from '@dto';
import { matchesFileSignature, uploadedFileHeads } from './file-signature';

export function validateRequestFiles(context: RegisteredContext<any>, request: any): AladoServerError | undefined {
  const { files } = context.request;
  if (files) {
    for (const file in files) {
      const { required, mimetypes, maxSize, requiredError, maxSizeError, mimetypeError, verifyContent } = files[file];
      if (required && (!request.files || !request.files[file])) {
        return requiredError;
      }
      const uploaded = request.files?.[file];
      if (!uploaded) {
        if (required) {
          return requiredError;
        }
        continue;
      }
      // parsing.repeatedFiles: 'array' gives every file of a repeated field: each one is checked
      for (const one of Array.isArray(uploaded) ? uploaded : [uploaded]) {
        const { size, mimetype } = one;
        // media types are case-insensitive (RFC 9110 8.3.1); the parser already gives them lower-cased
        if (!mimetypes.some((allowed: string) => allowed.toLowerCase() === mimetype)) {
          return mimetypeError;
        }
        if (size > maxSize) {
          return maxSizeError;
        }
        // the declared type is the client's word; the first bytes have to agree with it
        if (verifyContent !== false && !matchesFileSignature(mimetype, uploadedFileHeads.get(one))) {
          return mimetypeError;
        }
      }
    }
    if (!context.options?.allowUnknownFields) {
      for (const f in request.files) {
        if (!files[f]) {
          delete request.files[f];
        }
      }
    }
  } else {
    request.files = {};
  }
}
