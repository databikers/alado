import { readdirSync } from 'fs';
import { clearRoutePath } from './clear-route-path';

export const swaggerContentTypes: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  map: 'application/json; charset=utf-8',
  html: 'text/html; charset=utf-8',
  png: 'image/png',
};

let assetPath: string | undefined;
let fileNames: Set<string> | undefined;

export function swaggerUiAssetPath(): string {
  if (assetPath === undefined) {
    // not require('swagger-ui-dist'): that runs Swagger UI's whole browser bundle (about 40 MB of memory
    // and 100 ms at every start), only to learn where its files are
    assetPath = require('swagger-ui-dist/absolute-path.js')() as string;
  }
  return assetPath;
}

// what the docs page loads (index.html and the initializer), and the OAuth2 redirect page Swagger UI
// opens for "Authorize". The package holds more: other bundles, index.js, absolute-path.js and
// megabytes of source maps, none of which the page needs, so none of which an API should publish
const pageFiles: ReadonlySet<string> = new Set([
  'index.html',
  'index.css',
  'swagger-ui.css',
  'swagger-ui-bundle.js',
  'swagger-ui-standalone-preset.js',
  'swagger-initializer.js',
  'favicon-16x16.png',
  'favicon-32x32.png',
  'oauth2-redirect.html',
  'oauth2-redirect.js',
]);

/** The files of the docs page that swagger-ui-dist has: the only files ever served. */
export function swaggerUiFileNames(): Set<string> {
  if (fileNames === undefined) {
    fileNames = new Set(
      readdirSync(swaggerUiAssetPath(), { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() &&
            pageFiles.has(entry.name) &&
            swaggerContentTypes[entry.name.slice(entry.name.lastIndexOf('.') + 1)],
        )
        .map((entry) => entry.name),
    );
  }
  return fileNames;
}

/** The OpenAPI document lives under the docs route: "/docs" -> "/docs/swagger.json". */
export function openApiJsonPath(docsRoute: string): string {
  return `${clearRoutePath(docsRoute || '')}/swagger.json`;
}

/**
 * Whether GET on this path (already through clearRoutePath) is answered by the docs: the docs
 * page, the OpenAPI document or a Swagger UI file. A route there could never be reached.
 */
export function isOpenApiPath(path: string, docsRoute: string): boolean {
  const route: string = clearRoutePath(docsRoute || '');
  if (path === route || path === openApiJsonPath(route)) {
    return true;
  }
  return path.startsWith(`${route}/`) && swaggerUiFileNames().has(path.slice(route.length + 1));
}
