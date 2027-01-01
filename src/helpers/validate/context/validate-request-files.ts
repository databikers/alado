import { AladoServerError, FilePropertyDefinition, RegisteredContext } from '@dto';
import { matchesFileSignature, uploadedFileHeads } from './file-signature';
import { RefusedFields } from './refused-fields';

function validateFile(definition: FilePropertyDefinition, uploaded: any): AladoServerError | undefined {
  const { required, mimetypes, maxSize, requiredError, maxSizeError, mimetypeError, verifyContent } = definition;
  if (!uploaded) {
    return required ? requiredError : undefined;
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

export function validateRequestFiles(
  context: RegisteredContext<any>,
  request: any,
  // given: a refused file is added here and the next one is checked, instead of being the answer
  refused?: RefusedFields,
): AladoServerError | undefined {
  const { files } = context.request;
  if (files) {
    for (const file in files) {
      const error: AladoServerError | undefined = validateFile(files[file], request.files?.[file]);
      if (error) {
        if (!refused) {
          return error;
        }
        refused.add(`files.${file}`, error);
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
