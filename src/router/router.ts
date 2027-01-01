import { HttpMethod, httpMethods } from '@const';
import {
  AladoConfigurationError,
  AladoServerLogger,
  CompiledHooks,
  Context,
  RateLimit,
  RegisteredContext,
  Request,
  Response,
  Route,
  RouteInfo,
} from '@dto';
import { RouterOptions } from '@options';
import { openApiDocFactory } from '@factory';
import {
  bodyMethods,
  bodyReaders,
  clearRoutePath,
  corsAllowOrigin,
  corsRequestedHeaders,
  corsStaticHeaders,
  isOpenApiPath,
  normalizeHeaderNames,
  normalizeRequiredFields,
  compileHooks,
  routeHookNames,
  compileRateLimit,
  RateLimiter,
  responseDto,
  takeWholeBody,
  assertWholeBodyReaders,
  validateContext,
  safeLog,
} from '@helper';

const pathVariableRegex = /:([^/]+)/g;
const pathParamNameRegExp: RegExp = /^[A-Za-z_][\w-]*$/;

export const malformedPathError = { statusCode: 400, message: 'Malformed path parameter' };

/**
 * Path params arrive percent-encoded ("john%20doe"); handlers get the decoded value. Only values
 * containing '%' are decoded, so the common case costs nothing. Malformed encoding gives undefined.
 */
function decodePathParam(value: string): string | undefined {
  if (value.indexOf('%') === -1) {
    return value;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function toRoutePattern(path: string): { pattern: string; params: string[] } {
  const params: string[] = [];
  let pattern: string = '';
  let last: number = 0;
  for (const match of path.matchAll(pathVariableRegex)) {
    pattern += escapeRegExp(path.slice(last, match.index));
    pattern += '([^/]+?)';
    params.push(match[1]);
    last = (match.index as number) + match[0].length;
  }
  pattern += escapeRegExp(path.slice(last));
  return { pattern, params };
}

// "/a/b" -> ["a", "b"]; the root path ("" after clearRoutePath) has no segments
function splitPath(cleanPath: string): string[] {
  return cleanPath === '' || cleanPath === '/' ? [] : cleanPath.slice(1).split('/');
}

/**
 * The literal child of a node for a segment: as it was sent, then decoded, so that "/my file",
 * "/café" and "/~u" are found under the URLs clients send for them ("/my%20file", "/caf%C3%A9") and
 * under any other valid spelling ("/%7Eu"; RFC 3986 6.2.2.2). A "%2F" never makes a path separator:
 * no registered segment holds a "/".
 */
function literalChild(node: TrieNode, segment: string, key: string, lowerCase: boolean): TrieNode | undefined {
  const child: TrieNode | undefined = node.statics?.get(key);
  if (child !== undefined || node.statics === null || segment.indexOf('%') === -1) {
    return child;
  }
  const decoded: string | undefined = decodePathParam(segment);
  return decoded === undefined ? undefined : node.statics.get(lowerCase ? decoded.toLowerCase() : decoded);
}

/**
 * Depth-first search for the route matching the rest of `path` from `start` (just after a '/'):
 * the literal child first, then param children; `values` collects param values on the way down
 * and is unwound on backtracking. Segments are read in place, so a lookup allocates nothing but
 * the segment strings. Recursion depth is bounded by the deepest registered route.
 */
function findRoute(node: TrieNode, path: string, start: number, lowerCase: boolean, values: string[]): TrieNode | null {
  if (start > path.length) {
    return node.route !== null ? node : null;
  }
  let end: number = path.indexOf('/', start);
  if (end === -1) {
    end = path.length;
  }
  const segment: string = path.slice(start, end);
  const key: string = lowerCase ? segment.toLowerCase() : segment;
  if (node.statics !== null) {
    const child: TrieNode | undefined = literalChild(node, segment, key, lowerCase);
    if (child !== undefined) {
      const found: TrieNode | null = findRoute(child, path, end + 1, lowerCase, values);
      if (found !== null) {
        return found;
      }
    }
  }
  if (node.params !== null) {
    for (let j: number = 0; j < node.params.length; j++) {
      const edge: ParamEdge = node.params[j];
      // a param needs at least one character, as ([^/]+?) did
      if (key.length > edge.prefix.length && (edge.prefix === '' || key.startsWith(edge.prefix))) {
        values.push(edge.prefix === '' ? segment : segment.slice(edge.prefix.length));
        const found: TrieNode | null = findRoute(edge.node, path, end + 1, lowerCase, values);
        if (found !== null) {
          return found;
        }
        values.pop();
      }
    }
  }
  return null;
}

/** Like findRoute(), but visits every match and collects the methods of the routes ending there. */
function collectMethods(node: TrieNode, path: string, start: number, lowerCase: boolean, found: Set<string>): void {
  if (start > path.length) {
    node.methods?.forEach((method: string) => found.add(method));
    return;
  }
  let end: number = path.indexOf('/', start);
  if (end === -1) {
    end = path.length;
  }
  const segment: string = path.slice(start, end);
  const key: string = lowerCase ? segment.toLowerCase() : segment;
  const child: TrieNode | undefined = literalChild(node, segment, key, lowerCase);
  if (child !== undefined) {
    collectMethods(child, path, end + 1, lowerCase, found);
  }
  if (node.params !== null) {
    for (let j: number = 0; j < node.params.length; j++) {
      const edge: ParamEdge = node.params[j];
      if (key.length > edge.prefix.length && (edge.prefix === '' || key.startsWith(edge.prefix))) {
        collectMethods(edge.node, path, end + 1, lowerCase, found);
      }
    }
  }
}

const hasOperations = (path: object | undefined): boolean => path !== undefined && Object.keys(path).length > 0;

type RouterUseArgs =
  | [
      HttpMethod,
      string,
      Context<any>,
      (request: Request) => void,
    ]
  | [
      HttpMethod,
      string,
      (request: Request) => void,
    ];
/**
 * One path segment level of the route trie. A route segment is either literal ("users") or an
 * optional literal prefix followed by a param that runs to the end of the segment (":id", "v:version").
 */
type TrieNode = {
  // literal next segments, keyed like routeKey() (lower-cased for case-insensitive routes)
  statics: Map<string, TrieNode> | null;
  // param next segments, longest prefix first, so "v:version" is tried before ":id"
  params: ParamEdge[] | null;
  // the route ending here (first registration wins) and the names of its params, in path order
  route: Route<any> | null;
  names: string[] | null;
  // all-methods trie only: the methods that have a route ending here
  methods: Set<string> | null;
};
type ParamEdge = { prefix: string; node: TrieNode };

const newTrieNode = (): TrieNode => ({ statics: null, params: null, route: null, names: null, methods: null });

export class Router {
  // per-method lookup structures, extended on every use(): exact (lower-cased) path -> route for
  // routes without params (one hash lookup), and a segment trie holding every route
  private staticRoutes: Map<string, Map<string, Route<any>>> = new Map();
  private tries: Map<string, TrieNode> = new Map();
  // every route of every method, for listing the methods a path accepts (405 Allow)
  private anyMethodTrie: TrieNode = newTrieNode();
  public readonly options: RouterOptions;
  public readonly openApiDocObject: any;
  // grows with every registered route: what was built from the routes (the served document) is rebuilt
  public revision: number = 0;
  // true once a route has an onFinished hook: requests are timed from then on
  public timed: boolean = false;
  public readonly logger: AladoServerLogger;
  private readonly caseSensitive: boolean;
  // "<METHOD> <shape>" -> path it was registered with, to refuse routes that could never match
  private readonly registeredShapes: Map<string, string> = new Map();
  private readonly regExpFlags: string;

  constructor(options: RouterOptions, openApiDocObject: any) {
    this.options = {
      cors: options.cors,
      openApiDoc: options.openApiDoc,
      rateLimited: options.rateLimited,
      parsing: options.parsing,
    };
    this.caseSensitive = options.caseSensitiveRoutes !== false;
    this.regExpFlags = this.caseSensitive ? '' : 'i';
    this.openApiDocObject = openApiDocObject;
    this.logger = options.logger as AladoServerLogger;
  }

  use(
    method: HttpMethod,
    uri: string,
    context: Context<any>,
    handler: (request: Request) => Response<any> | Promise<Response<any>>,
  ) {
    let routeHooks: CompiledHooks | undefined;
    let routeLimit: RateLimit | false | undefined;
    let declared: ReturnType<typeof responseDto>;
    try {
      if (!httpMethods.includes(method)) {
        throw new Error(`Method should be on of ${httpMethods.join(', ')}`);
      }

      if (!uri || typeof uri !== 'string') {
        throw new Error(`uri should be a string`);
      }

      // "*", "**", "*rest" and "file*" match the rest of a path or a segment in other frameworks: here
      // "/files/*" answered a request for "/files/*" only, and nothing said so. Inside a segment ("/c*d")
      // it is a character like any other
      if (splitPath(clearRoutePath(uri)).some((part: string) => part.startsWith('*') || part.endsWith('*'))) {
        throw new AladoConfigurationError(
          'WILDCARD_PATH',
          `Route ${method} ${clearRoutePath(uri)}: alado has no wildcard routes, and "*" would match that character ` +
            `only. Declare a parameter for each segment ("/files/:folder/:name")`,
        );
      }

      // the docs page, its swagger.json and Swagger UI's files are answered before any route
      if (
        this.options.openApiDoc?.enable &&
        (method === HttpMethod.GET || method === HttpMethod.HEAD) &&
        isOpenApiPath(clearRoutePath(uri), this.options.openApiDoc.route as string)
      ) {
        throw new AladoConfigurationError(
          'ROUTE_RESERVED_FOR_OPEN_API',
          `Route ${method} ${clearRoutePath(uri) || '/'} is used by the Open API docs already`,
        );
      }

      // a second route of the same method and path shape would never be reached: the first one wins
      const shape: string = `${method} ${this.routeShape(clearRoutePath(uri))}`;
      const registered: string | undefined = this.registeredShapes.get(shape);
      if (registered !== undefined) {
        const same: boolean = registered === clearRoutePath(uri);
        throw new AladoConfigurationError(
          'ROUTE_ALREADY_REGISTERED',
          `Route ${method} ${clearRoutePath(uri) || '/'} is already registered` +
            (same ? '' : ` as ${method} ${registered || '/'} (same path with other parameter names)`),
        );
      }

      // A parameter runs to the end of its segment, so "/files/:name.json" declares a parameter
      // called "name.json" (matching "report.xml" too), and a name used twice keeps one value only
      const names: string[] = toRoutePattern(clearRoutePath(uri)).params;
      for (const name of names) {
        if (!pathParamNameRegExp.test(name)) {
          throw new AladoConfigurationError(
            'INVALID_PATH_PARAMETER',
            `Route ${method} ${clearRoutePath(uri) || '/'}: parameter ":${name}" should be a name of letters, digits, ` +
              `"_" or "-" that ends its path segment (text after a parameter is part of its name)`,
          );
        }
      }
      const repeated: string | undefined = names.find((name: string, i: number) => names.indexOf(name) !== i);
      if (repeated !== undefined) {
        throw new AladoConfigurationError(
          'INVALID_PATH_PARAMETER',
          `Route ${method} ${clearRoutePath(uri) || '/'}: parameter ":${repeated}" is declared twice`,
        );
      }

      takeWholeBody(context, `${method} ${clearRoutePath(uri) || '/'}`);
      validateContext(context, this.options.openApiDoc?.enable, `${method} ${clearRoutePath(uri) || '/'}`);
      assertWholeBodyReaders(context, `${method} ${clearRoutePath(uri) || '/'}`);
      declared = context.response && responseDto(context.response, `${method} ${clearRoutePath(uri) || '/'}`);
      routeHooks = compileHooks(context.hooks, 'Context.hooks', routeHookNames);
      routeLimit = compileRateLimit(context.rateLimit, 'Context.rateLimit', true);

      // the body of these methods is never read: a declaration that needs it could never be satisfied
      if (!bodyMethods.has(method)) {
        const readers: string[] = bodyReaders(context);
        if (readers.length) {
          throw new AladoConfigurationError(
            'BODY_NOT_ALLOWED',
            `Route ${method} ${clearRoutePath(uri) || '/'} reads the request body (${readers.join(', ')}), ` +
              `but ${method} requests have no body: use ${HttpMethod.POST}, ${HttpMethod.PUT}, ` +
              `${HttpMethod.PATCH} or ${HttpMethod.QUERY}`,
          );
        }
      }

      if (typeof handler !== 'function') {
        throw new Error(`handler should be a function`);
      }
    } catch (e) {
      safeLog(this.logger, 'log', `Detected an error during the defining route ${method} ${uri}`);
      throw e;
    }
    const pathData: any = {};
    const openApiMethod: string = method.toLowerCase();

    const cleanUri: string = clearRoutePath(uri);
    // the path as requests reach it: an OpenAPI path starts with '/' ("/users/", "//users" and "users"
    // are all "/users", and the root is "/", not "")
    let openApiRoute: string = cleanUri || '/';
    const { pattern, params } = toRoutePattern(cleanUri);
    const literal: string | undefined = params.length ? undefined : this.routeKey(cleanUri);
    const route: string = `${method}${pattern}`;
    const optionsRoute: string = `${HttpMethod.OPTIONS}${pattern}`;
    params.forEach((variable: string, i: number) => {
      pathData[variable] = i + 1;
      openApiRoute = openApiRoute.replace(`:${variable}`, `{${variable}}`);
    });

    // before the OpenAPI doc is built, so it lists such a field as required too
    normalizeRequiredFields(context);

    if (this.options.openApiDoc?.enable && !context?.options?.isHidden) {
      try {
        openApiDocFactory(
          openApiMethod,
          openApiRoute,
          declared ? { ...context, response: declared.response } : context,
          this.openApiDocObject,
          this.options.parsing,
        );
      } catch (e) {
        // no half-built operation of a route that does not exist
        delete this.openApiDocObject.paths[openApiRoute]?.[openApiMethod];
        if (!hasOperations(this.openApiDocObject.paths[openApiRoute])) {
          delete this.openApiDocObject.paths[openApiRoute];
        }
        safeLog(this.logger, 'log', `Detected an error during the defining route ${method} ${uri}`);
        throw e;
      }
      // a route under a limit, its own or the server's, may answer 429
      if (routeLimit || (routeLimit === undefined && this.options.rateLimited)) {
        this.openApiDocObject.paths[openApiRoute][openApiMethod].responses['429'] = {
          $ref: '#/components/responses/429',
        };
      }
    }

    // only now is the path taken: a registration that failed above can be repeated once it is corrected
    this.registeredShapes.set(`${method} ${this.routeShape(cleanUri)}`, cleanUri);

    // after the OpenAPI doc is built (it keeps the declared spelling); once here, not per request
    normalizeHeaderNames(context);
    context.request = context.request || {};
    context.request.headers = context.request.headers || {};
    context.request.query = context.request.query || {};
    context.request.body = context.request.body || {};
    context.request.path = context.request.path || {};
    context.request.files = context.request.files || {};

    const routeRegEx: RegExp = new RegExp(`^${route}\/?$`, this.regExpFlags);
    const optionsDataKey: string = this.getOptionsDataKey(method, routeRegEx);

    if (this.options.cors?.enable) {
      if (this.options.cors?.allowedMethods?.has(optionsDataKey)) {
        this.options.cors?.allowedMethods?.get(optionsDataKey).push(method);
      } else {
        this.options.cors.allowedMethods?.set(optionsDataKey, [
          HttpMethod.OPTIONS,
          method,
        ]);
        const optionsRouteRegEx: RegExp = new RegExp(`^${optionsRoute}\/?$`, this.regExpFlags);
        const optionsData: Route<any> = {
          route: optionsRouteRegEx,
          path: pathData,
          context: context as RegisteredContext<any>,
          info: { method: HttpMethod.OPTIONS, path: cleanUri || '/' },
          optionsDataKey: this.getOptionsDataKey(HttpMethod.OPTIONS, optionsRouteRegEx),
          handler: (request: Request) => {
            const headers: Record<string, string> = {
              'Access-Control-Allow-Methods': this.getOptionsData(optionsDataKey).join(', '),
              ...corsStaticHeaders(this.options.cors),
              // ?? and not ||: maxAge 0 (no preflight caching) is a valid value
              'Access-Control-Max-Age': Math.round(this.options.cors?.maxAge ?? 86400).toString(10),
            };
            const requested: string | undefined = corsRequestedHeaders(
              this.options.cors,
              request.request?.headers?.['access-control-request-headers'] as string | undefined,
            );
            if (requested !== undefined) {
              headers['Access-Control-Allow-Headers'] = requested;
              headers.Vary = 'Access-Control-Request-Headers';
            }
            const allowOrigin: string | undefined = corsAllowOrigin(
              this.options.cors,
              (request.request?.headers?.origin as string | undefined) || undefined,
            );
            if (allowOrigin !== undefined) {
              headers['Access-Control-Allow-Origin'] = allowOrigin;
            }
            return {
              statusCode: 204,
              headers,
            };
          },
        };
        this.index(HttpMethod.OPTIONS, cleanUri, literal, params, optionsData);
      }
    }
    this.revision++;
    const info: RouteInfo = { method, path: cleanUri || '/' };
    const data: Route<any> = {
      route: routeRegEx,
      path: pathData,
      context: context as RegisteredContext<any>,
      handler,
      optionsDataKey,
      info,
    };
    // one per registered route: its number tells it from the others in the server's perEndpoint keys
    data.limitKey = `|${this.revision}`;
    if (routeLimit !== undefined) {
      data.limiter = routeLimit === false ? false : new RateLimiter(routeLimit.requests, routeLimit.windowMs);
    }
    if (declared !== undefined) {
      data.responseFilter = declared.filter;
    }
    if (routeHooks !== undefined) {
      data.hooks = routeHooks;
      this.timed = this.timed || routeHooks.onFinished !== undefined;
    }
    this.index(method, cleanUri, literal, params, data);
  }

  /**
   * Adds one route to the lookup structures, in O(segments): nothing already registered is
   * re-sorted or recompiled. The first registration of a method + path shape wins.
   */
  protected index(method: string, cleanUri: string, literal: string | undefined, params: string[], data: Route<any>) {
    if (literal !== undefined) {
      const table = this.staticRoutes.get(method) || new Map<string, Route<any>>();
      if (!table.has(literal)) {
        table.set(literal, data);
      }
      this.staticRoutes.set(method, table);
    }
    let root: TrieNode | undefined = this.tries.get(method);
    if (root === undefined) {
      root = newTrieNode();
      this.tries.set(method, root);
    }
    const node: TrieNode = this.insertPath(root, cleanUri);
    const shape: TrieNode = this.insertPath(this.anyMethodTrie, cleanUri);
    shape.methods = shape.methods || new Set<string>();
    shape.methods.add(method);
    if (node.route === null) {
      node.route = data;
      node.names = params;
    }
  }

  protected getOptionsDataKey(method: string, routeRegEx: RegExp) {
    return routeRegEx.toString().replace(`^${method}\\/`, '');
  }

  public getOptionsData(key: string) {
    return this.options.cors?.allowedMethods?.get(key) || [];
  }

  parse(method: HttpMethod, uri: string): Route<any> | undefined {
    const route: Route<any> | undefined = this.match(method, clearRoutePath(uri));
    if (route?.malformedPath) {
      throw { ...malformedPathError };
    }
    return route;
  }

  /**
   * The path as the router sees it: parameter names do not matter ("/users/:id" and "/users/:slug"
   * are the same route), letters are folded when routes are case-insensitive. Same parameter rule
   * as insertPath().
   */
  private routeShape(cleanUri: string): string {
    return splitPath(cleanUri)
      .map((segment: string) => {
        const colon: number = segment.indexOf(':');
        return colon === -1 || colon === segment.length - 1
          ? this.routeKey(segment)
          : `${this.routeKey(segment.slice(0, colon))}:`;
      })
      .join('/');
  }

  /** Walks (and extends) the trie below `root` along the route's segments; returns the last node. */
  protected insertPath(root: TrieNode, cleanUri: string): TrieNode {
    let node: TrieNode = root;
    for (const segment of splitPath(cleanUri)) {
      // same rule as toRoutePattern(): a param starts at the first ':' that has a name after it
      const colon: number = segment.indexOf(':');
      if (colon === -1 || colon === segment.length - 1) {
        const key: string = this.routeKey(segment);
        node.statics = node.statics || new Map<string, TrieNode>();
        let child: TrieNode | undefined = node.statics.get(key);
        if (child === undefined) {
          child = newTrieNode();
          node.statics.set(key, child);
        }
        node = child;
        continue;
      }
      const prefix: string = this.routeKey(segment.slice(0, colon));
      node.params = node.params || [];
      let edge: ParamEdge | undefined = node.params.find((e: ParamEdge) => e.prefix === prefix);
      if (edge === undefined) {
        edge = { prefix, node: newTrieNode() };
        node.params.push(edge);
        // stable: equal prefix lengths keep registration order
        node.params.sort((a: ParamEdge, b: ParamEdge) => b.prefix.length - a.prefix.length);
      }
      node = edge.node;
    }
    return node;
  }

  /**
   * Same as parse(), for a path that already went through clearRoutePath().
   * Param-less routes are one hash lookup. Everything else walks the method's segment trie:
   * at each segment a literal child is tried before param children (longest prefix first),
   * backtracking on a dead end. Every trie node is visited at most once, so the cost depends
   * on the path, not on how many routes are registered. A malformed parameter is marked in the
   * result (malformedPath), not thrown: its 400 still needs the CORS headers and the limit of the route.
   */
  match(method: HttpMethod, uri: string): Route<any> | undefined {
    const table = this.staticRoutes.get(method);
    if (table !== undefined) {
      const data: Route<any> | undefined = table.get(this.routeKey(uri));
      if (data !== undefined) {
        return this.toResult(data, {});
      }
    }
    const root: TrieNode | undefined = this.tries.get(method);
    if (root === undefined) {
      return;
    }
    const values: string[] = [];
    // segments start after the leading '/'; the root path ("") has none, as 1 is past its end
    const node: TrieNode | null = findRoute(root, uri, 1, !this.caseSensitive, values);
    if (node === null) {
      return;
    }
    const names: string[] = node.names as string[];
    const path: Record<string, string> = {};
    let malformed: boolean = false;
    for (let i: number = 0; i < names.length; i++) {
      const value: string | undefined = decodePathParam(values[i]);
      malformed = malformed || value === undefined;
      path[names[i]] = value ?? values[i];
    }
    const result: Route<any> = this.toResult(node.route as Route<any>, path);
    if (malformed) {
      result.malformedPath = true;
    }
    return result;
  }

  /**
   * Methods that have a route for this path (already through clearRoutePath()), in httpMethods
   * order: the union over every route shape that matches, found in one walk of the all-methods
   * trie. Used for 405 responses, so it only runs when match() found nothing.
   */
  public methodsFor(uri: string): HttpMethod[] {
    const found: Set<string> = new Set<string>();
    collectMethods(this.anyMethodTrie, uri, 1, !this.caseSensitive, found);
    // HEAD is answered by the GET route where there is no HEAD route (RFC 9110 9.3.2)
    if (found.has(HttpMethod.GET)) {
      found.add(HttpMethod.HEAD);
    }
    return found.size ? httpMethods.filter((method: HttpMethod) => found.has(method)) : [];
  }

  protected routeKey(path: string): string {
    return this.caseSensitive ? path : path.toLowerCase();
  }

  protected toResult(data: Route<any>, path: Record<string, string>): Route<any> {
    return {
      route: data.route,
      path,
      context: data.context,
      handler: data.handler,
      optionsDataKey: data.optionsDataKey,
      info: data.info,
      hooks: data.hooks,
      limiter: data.limiter,
      limitKey: data.limitKey,
      responseFilter: data.responseFilter,
      allowedMethods: this.options.cors?.allowedMethods?.get(data.optionsDataKey as string),
    };
  }
}
