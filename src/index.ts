import {
  createResponder,
  discoveryPath,
  metadataPath,
  parseOptions,
  type OAuth,
  type PoppyOptions as Options,
} from "poppy-core";

export interface PoppyOptions extends Omit<Options, "supabaseUrl" | "auth" | "oauth"> {
  oauth?: Omit<OAuth, "resourcePaths"> | undefined;
  /** Router mount point before the origin rewrite, e.g. /shop. */
  basepath?: string | undefined;
}

function compile(input: PoppyOptions) {
  // Object rest would silently drop hidden or inherited controls such as enabled: false.
  if (
    !input ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Object.values(Object.getOwnPropertyDescriptors(input)).some(
      (field) => !field.enumerable || !("value" in field),
    )
  )
    throw new TypeError("[tanstack-start-poppy] expected plain enumerable options");
  const { basepath = "", ...options } = input;
  // URL silently collapses dot segments; accept only literal mount points.
  if (typeof basepath !== "string" || !/^(?:\/(?!\.{1,2}(?:\/|$))[\w.~-]+)*\/?$/.test(basepath))
    throw new TypeError("[tanstack-start-poppy] basepath: use a path like /shop");
  const base = basepath.replace(/\/$/, "");
  try {
    // Guest sites reserve a root 404, not OAuth metadata for each advertised MCP URL.
    const config = parseOptions({
      ...options,
      manageOAuthRoute:
        !options.oauth && options.manageOAuthRoute === true ? false : options.manageOAuthRoute,
    });
    const core = createResponder({
      ...config,
      manageOAuthRoute: options.manageOAuthRoute ?? config.manageOAuthRoute,
    });
    for (const link of Object.values(core.config.document.supported_versions ?? {})) {
      // Router rewrites can make a prefixed or percent-encoded path reach the same handler.
      const path = new URL(link).pathname.replace(/%[\da-f]{2}/gi, (escape) =>
        String.fromCharCode(parseInt(escape.slice(1), 16)),
      );
      if ([discoveryPath, metadataPath].some((route) => path === route || path === base + route))
        throw new TypeError("supported_versions: choose a separate document");
    }
    return { core, base };
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    throw new TypeError(`[tanstack-start-poppy] ${cause.message.replace(/\[(\d+)\]/g, ".$1")}`, {
      cause,
    });
  }
}

function handler(options: PoppyOptions, fileRoute: boolean) {
  const { core, base } = compile(options);
  const discovery = base + discoveryPath;
  const metadata = core.config.manageOAuthRoute ? base + metadataPath : undefined;
  return (request: Request) => {
    // Start strips the router basepath from file-route context but not the Fetch request.
    const { pathname, host, protocol, port } = new URL(request.url);
    const matched = pathname === discovery || pathname === metadata;
    if (!matched && !fileRoute) return;
    const raw = request.headers.get("host") ?? host;
    // URL drops :80 on HTTP hops, but it is a distinct public HTTPS authority.
    const strippedPort = protocol === "http:" && !port && raw.toLowerCase() === host + ":80";
    const result = core.respond({
      path: pathname === metadata ? metadataPath : discoveryPath,
      method: request.method,
      // File routes also receive noncanonical aliases. Fail closed instead of serving the document.
      host: matched ? raw : undefined,
      authority: strippedPort ? undefined : host,
      ifMatch: request.headers.get("if-match"),
      ifNoneMatch: request.headers.get("if-none-match"),
    })!;
    if (result.status === 200 || result.status === 304)
      result.headers["Cache-Control"] = "public, max-age=3600";
    return new Response(result.body, result);
  };
}

/** Pass to createMiddleware().server(). Unmanaged requests continue down the chain. */
export function poppy(options: PoppyOptions) {
  const serve = handler(options, false);
  return <T>({ request, next }: { request: Request; next: () => T }): Response | T =>
    serve(request) ?? next();
}

/** Use as the ANY handler on each well-known file route you own. */
export function poppyRoute(options: PoppyOptions) {
  const serve = handler(options, true);
  return ({ request }: { request: Request }) => serve(request)!;
}
