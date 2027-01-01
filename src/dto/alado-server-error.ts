/** One refused field of a request: `body.email`, `query.page`, `files.avatar`. */
export type FieldError = {
  field: string;
  message: string;
};

export type AladoServerError = {
  statusCode: number;
  message: string;
  // every refused field, with validationErrors: 'all'
  errors?: FieldError[];
};
