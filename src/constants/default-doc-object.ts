// filled in while routes are registered, with schemas in the dialect of OpenAPI 3.0; served as 3.2
// (see openApi32())
export const defaultOpenApiDocObject: any = {
  openapi: '3.2.0',
  info: {
    title: '',
    version: '1.0.0',
    description: '',
  },
  servers: [],
  paths: {},
  components: {
    schemas: {
      Error: {
        properties: {
          message: {
            type: 'string',
          },
        },
      },
    },
    securitySchemes: {},
    responses: {
      '204': {
        description: 'No content',
      },
      '401': {
        description: 'Unauthorized',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '402': {
        description: 'Payment required',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '403': {
        description: 'Forbidden',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '404': {
        description: 'Not Found',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '405': {
        description: 'Method Not Allowed',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '409': {
        description: 'Conflict',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '413': {
        description: 'Request entity too large',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '429': {
        description: 'Too many requests',
        // every 429 alado sends carries it (rateLimit): clients generated from the document can read it
        headers: {
          'Retry-After': {
            description: 'Seconds to wait before the next request is let through',
            schema: {
              type: 'integer',
              minimum: 1,
            },
          },
        },
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
      '451': {
        description: 'Unavailable For Legal Reasons',
        content: {
          'application/json': {
            schema: {
              $ref: '#/components/schemas/Error',
            },
          },
        },
      },
    },
  },
  security: [],
};
