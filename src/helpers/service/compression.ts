import { Transform } from 'stream';
import { brotliCompress, constants, createBrotliCompress, createGzip, gzip } from 'zlib';
import { Compression, CompressionOptions, ContentCoding } from '@options';

const codings: readonly ContentCoding[] = [
  'br',
  'gzip',
];

/** `serverOptions.compression` checked and complete; undefined when it is off. */
export function compileCompression(given: unknown): Compression | undefined {
  const name: string = 'AladoServerOptions.compression';
  if (given === undefined || given === false) {
    return undefined;
  }
  if (given !== true && (given === null || typeof given !== 'object' || Array.isArray(given))) {
    throw new Error(`${name} should be a boolean or { threshold, encodings }`);
  }
  const options: CompressionOptions = given === true ? {} : (given as CompressionOptions);
  const unknown: string | undefined = Object.keys(options).find((key) => key !== 'threshold' && key !== 'encodings');
  if (unknown !== undefined) {
    throw new Error(`${name}.${unknown} is not an option: use threshold and encodings`);
  }
  const { threshold = 1024, encodings = [...codings] } = options;
  if (!Number.isSafeInteger(threshold) || threshold < 0) {
    throw new Error(`${name}.threshold should be a number of bytes from 0`);
  }
  if (!Array.isArray(encodings) || !encodings.length || encodings.some((coding) => !codings.includes(coding))) {
    throw new Error(`${name}.encodings should list ${codings.join(' or ')}`);
  }
  return { threshold, encodings: [...encodings] };
}

// text formats; images, video, archives and most fonts are compressed already. text/event-stream is not
// here: an event has to leave at once, and proxies and clients disagree about a compressed stream of them
const compressible: RegExp =
  /^(?:text\/(?!event-stream)[\w.+-]+|application\/(?:json|xml|javascript|ecmascript|graphql|x-ndjson|ndjson|jsonl|yaml|x-yaml|sql|rtf|wasm|x-www-form-urlencoded|[\w.+-]+\+(?:json|xml|yaml|text))|image\/(?:svg\+xml|bmp|x-icon|vnd\.microsoft\.icon)|font\/(?:ttf|otf))$/;

export function isCompressible(contentType: string): boolean {
  return compressible.test(contentType.split(';')[0].trim().toLowerCase());
}

/**
 * The coding for a request: the one of `offered` with the highest q in Accept-Encoding, the first of
 * them on a tie (RFC 9110 12.5.3). undefined: the body goes out as it is.
 */
export function negotiateCoding(
  header: string | undefined,
  offered: readonly ContentCoding[],
): ContentCoding | undefined {
  if (!header) {
    return undefined;
  }
  const weights: Map<string, number> = new Map();
  for (const item of header.split(',')) {
    const [
      name,
      ...parameters
    ] = item.split(';').map((part: string) => part.trim().toLowerCase());
    const q: string | undefined = parameters.find((parameter: string) => parameter.startsWith('q='));
    const weight: number = q === undefined ? 1 : Number(q.slice(2));
    weights.set(name === 'x-gzip' ? 'gzip' : name, Number.isFinite(weight) ? weight : 0);
  }
  let best: ContentCoding | undefined;
  let bestWeight: number = 0;
  for (const coding of offered) {
    const weight: number = weights.get(coding) ?? weights.get('*') ?? 0;
    if (weight > bestWeight) {
      best = coding;
      bestWeight = weight;
    }
  }
  // "identity;q=1, gzip;q=0.5": the client would rather have it uncompressed
  return bestWeight < (weights.get('identity') ?? 0) ? undefined : best;
}

// the levels for answers made on the fly: brotli's default, 11, is for files compressed once
const brotliParams = (size?: number): Record<number, number> => ({
  [constants.BROTLI_PARAM_QUALITY]: 4,
  ...(size === undefined ? {} : { [constants.BROTLI_PARAM_SIZE_HINT]: size }),
});

/** Compresses a whole body in the thread pool of Node, off the event loop. */
export function compressBody(
  coding: ContentCoding,
  body: string | Uint8Array,
  size: number,
  done: (error: Error | null, compressed: Buffer) => void,
): void {
  if (coding === 'br') {
    brotliCompress(body, { params: brotliParams(size) }, done);
  } else {
    gzip(body, done);
  }
}

/** Compresses a stream. Every chunk is passed on at once: lines written one by one arrive one by one. */
export function compressStream(coding: ContentCoding): Transform {
  return coding === 'br'
    ? createBrotliCompress({ params: brotliParams(), flush: constants.BROTLI_OPERATION_FLUSH })
    : createGzip({ flush: constants.Z_SYNC_FLUSH });
}
