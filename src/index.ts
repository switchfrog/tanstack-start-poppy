import { parseOptions, type PoppyOptions } from "./options";

export type { PoppyOptions };

function respond(method: string, status: 200 | 304 | 404 | 405 | 412, body: string | null) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": status === 200 || status === 304 ? "public, max-age=3600" : "no-store",
    "X-Content-Type-Options": "nosniff",
    Vary: "Host",
  });
  if (status === 405) headers.set("Allow", "GET, HEAD");
  return new Response(method === "HEAD" ? null : body, { status, headers });
}

/** Pass to createMiddleware().server(). Unmanaged requests continue down the chain. */
export function poppy(options: PoppyOptions) {
  const { documents, discovery, metadata } = parseOptions(options);

  return function handle<T>({ request, next }: { request: Request; next: () => T }): Response | T {
    // Start strips the router basepath from file-route context but not the Fetch request.
    const { pathname, host, protocol, port } = new URL(request.url);
    if (pathname !== discovery && pathname !== metadata) return next();

    // URL drops :80 on HTTP hops, but it is a distinct public HTTPS authority.
    const raw = request.headers.get("host")?.toLowerCase() ?? host;
    const pair = documents.get(raw);
    const body = pathname === discovery ? pair?.discovery : pair?.metadata;
    const { method } = request;
    const strippedPort = protocol === "http:" && !port && raw === host + ":80";
    if (!body || (!strippedPort && pair !== documents.get(host)))
      return respond(method, 404, '{"error":"not_found"}');
    if (method !== "GET" && method !== "HEAD")
      return respond(method, 405, '{"error":"method_not_allowed"}');
    const match = request.headers.get("if-match");
    if (match !== null && match !== "*")
      return respond(method, 412, '{"error":"precondition_failed"}');
    if (request.headers.get("if-none-match") === "*") return respond(method, 304, null);
    return respond(method, 200, body);
  };
}

/** Use as the ANY handler on each well-known file route you own. */
export function poppyRoute(options: PoppyOptions) {
  const handle = poppy(options);
  // A server-only route cannot defer to next() when Router also matches a noncanonical URL.
  return ({ request }: { request: Request }) =>
    handle({ request, next: () => respond(request.method, 404, '{"error":"not_found"}') });
}
