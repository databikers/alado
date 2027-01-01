export type ContentCoding = 'br' | 'gzip';

export type CompressionOptions = {
  // the smallest body that is compressed, in bytes (default 1024): a small one gains nothing
  threshold?: number;
  // what is offered, the preferred one first (default ['br', 'gzip'])
  encodings?: ContentCoding[];
};

export type Compression = Required<CompressionOptions>;
