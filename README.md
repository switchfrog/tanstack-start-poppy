# tanstack-start-poppy

TanStack Start middleware and file-route handler for [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec.md) discovery (`/.well-known/poppy.json`) and optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth protected-resource metadata (`/.well-known/oauth-protected-resource`), built on `poppy-core`.

```sh
npm install tanstack-start-poppy
```

Requires TanStack Start 1.140.2+ (`createCsrfMiddleware` in the React example below requires 1.168.0+) on Node.js 22.12+ or any Fetch runtime such as Cloudflare Workers.

In `src/start.ts`, register `poppy()` after canonical host redirects and CORS, and ahead of session middleware, auth gates, locale redirects, and catch-all routes:

```ts
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { poppy } from "tanstack-start-poppy";

const csrf = createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" });
const discovery = createMiddleware().server(
  poppy({
    organization: { name: "Example", domain: "example.com" },
    manageOAuthRoute: true,
  }),
);

export const startInstance = createStart(() => ({ requestMiddleware: [csrf, discovery] }));
```

This serves `/.well-known/poppy.json` for `example.com` and claims `/.well-known/oauth-protected-resource` to return a JSON `404` before any HTML catch-all route runs.

## 60-second local check

Allow your configured domain in Vite and bind to loopback:

```sh
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=example.com npm run dev -- --host 127.0.0.1
```

In another terminal, use the port Vite printed:

```sh
curl -i -H 'Host: example.com' http://127.0.0.1:5173/.well-known/poppy.json
curl -i -H 'Host: example.com' http://127.0.0.1:5173/.well-known/oauth-protected-resource
```

`poppy.json` returns `200` with:

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example", "domain": "example.com" },
  "web": {}
}
```

`web: {}` advertises ordinary signed-out web browsing, while `/.well-known/oauth-protected-resource` returns `404` JSON (`{"error":"not_found"}`) until you configure `oauth`. In production, serve both paths at your HTTPS origin root.

Against a built local or staging server (Vite's dev server blocks unknown `Host` headers before Start runs), run [`poppy-conformance`](https://github.com/switchfrog/poppy-conformance) to verify host isolation, `HEAD` responses, and OAuth metadata:

```sh
npx poppy-conformance --url http://127.0.0.1:3000 --host example.com
```

## Options

Only `organization` is required. The discovery documents are public. Keep credentials out of `PoppyOptions`.

| Option | What to supply |
| --- | --- |
| `organization` | `name`, `domain` (no scheme or `:443`) and optional HTTPS `logo_uri`. |
| `hosts` | Exact public hosts, including non-default ports. Replaces `[organization.domain]`. Each gets its own document. |
| `enabled` | Defaults to `true`. Set to `false` for uncached 404s on managed paths. |
| `manageOAuthRoute` | Defaults to `true` with `oauth`, otherwise `false`. Set to `false` to leave metadata to the app, even when discovery is disabled. |
| `basepath` | Internal mount point, e.g. `"/shop"`. Defaults to the origin root. |
| `web` | Defaults to `{}` (guest browsing). See browser sign-in below. |
| `oauth`, `apis` | Existing issuer and OpenAPI or MCP services, as below. |
| `agent.protocols` | Entries with `type`, `endpoint` and `description`. For `poppy`, optional `access` is `session` or `signed_in`. |
| `tasks` | `{ endpoint }` for your task service. |
| `extensions` | Standard names or `domain/name` mapped to arrays of `{ version, endpoint?, ... }`. Use a lowercase domain, printable ASCII names and major versions like `"1"`. |
| `supported_versions` | Other `major.minor` versions mapped to distinct HTTPS documents on the same host. `protocol_version` is fixed at `"1.0"`. |

## Connect an existing issuer or API

Wire `oauth` and `apis` into `createMiddleware().server(poppy(options))` in `src/start.ts` (the middleware only publishes discovery metadata; your existing services still issue tokens and verify sessions):

```ts
import { createMiddleware } from "@tanstack/react-start";
import { poppy, type PoppyOptions } from "tanstack-start-poppy";

const options = {
  organization: {
    name: "Example",
    domain: "example.com",
    logo_uri: "https://example.com/logo.png",
  },
  oauth: {
    issuer: "https://auth.example.com",
    scopes_supported: ["orders:read"],
    scopes: { "orders:read": "Read your orders" },
    scope_hints: { "orders:read": { changes: "none", personal_data: true } },
  },
  apis: [
    { type: "openapi", url: "https://example.com/openapi.json", description: "Look up orders" },
    { type: "mcp", url: "https://example.com/mcp", description: "Search the catalog" },
  ],
} satisfies PoppyOptions;

export const discovery = createMiddleware().server(poppy(options));
```

With `oauth` configured, the two routes return:

```jsonc
// GET /.well-known/oauth-protected-resource -> 200
{
  "resource": "https://example.com",
  "authorization_servers": ["https://auth.example.com"],
  "scopes_supported": ["orders:read"]
}

// GET /.well-known/poppy.json -> 200
{
  "protocol_version": "1.0",
  "organization": {
    "name": "Example",
    "domain": "example.com",
    "logo_uri": "https://example.com/logo.png"
  },
  "web": {},
  "apis": [
    { "type": "openapi", "url": "https://example.com/openapi.json", "description": "Look up orders" },
    { "type": "mcp", "url": "https://example.com/mcp", "description": "Search the catalog" }
  ],
  "auth": {
    "issuer": "https://auth.example.com",
    "scopes": { "orders:read": "Read your orders" },
    "scope_hints": {
      "orders:read": { "changes": "none", "personal_data": true }
    }
  }
}
```

List `https://example.com` (no trailing slash) in your authorization server's RFC 8414 `protected_resources`. Each `scope_hints` entry sets `changes` to `"none"`, `"reversible"`, or `"irreversible"` based on the most consequential action that scope permits.

- **App-owned OAuth metadata**: If another route in your app already serves `/.well-known/oauth-protected-resource`, pass `manageOAuthRoute: false` (or omit `manageOAuthRoute` when `oauth` isn't set) and include `scopes_supported` in your own metadata handler. An MCP endpoint with account access needs its own RFC 9728 metadata document with `resource: "https://example.com/mcp"` and the same issuer.
- **Pausing agent sign-in**: Set `oauth.disabled: true` (omitting `scopes`, `scope_hints`, and `scopes_supported`) to keep your issuer published on both endpoints while adding `auth.disabled: true` to `poppy.json`.

### Browser sign-in and API-only sites

- **Browser sign-in (`web.browser_session_endpoint`)**: Point this at your existing HTTPS browser-join base URL, without a trailing slash or query string (the same rule applies to `poppy` conversation endpoints in `agent.protocols`). If browser sign-in grants full account access, set `web.unscoped: true` and say so in `oauth.scopes["poppy:browser-sign-in"]`.
- **API-only (`web.disabled: true`)**: Asks agents to use your declared `apis` or `agent` endpoints instead of browsing HTML pages. Requires at least one `apis` or `agent` entry and no `browser_session_endpoint`.

## Routing

Middleware serves the two paths at the origin root even if Router uses a basepath. If only `/shop` reaches Start, internally rewrite both public URLs to `/shop/.well-known/…` and set `basepath: "/shop"`. Don't redirect clients to that subpath.

If you prefer file routes over global middleware, mount `poppyRoute(options)` as the `ANY` handler in `src/routes/[.]well-known.poppy[.]json.ts` (the square brackets around the dots are literal) and, when managing OAuth metadata, `src/routes/[.]well-known.oauth-protected-resource.ts`. If TanStack Router uses a basepath, pass the same `basepath` in `options`:

```ts
// src/routes/[.]well-known.poppy[.]json.ts
import { createFileRoute } from "@tanstack/react-router";
import { poppyRoute } from "tanstack-start-poppy";

export const Route = createFileRoute("/.well-known/poppy.json")({
  server: {
    handlers: {
      ANY: poppyRoute({
        organization: { name: "Example", domain: "example.com" },
      }),
    },
  },
});
```

## Troubleshooting

**Unexpected 404.** Check `hosts` (including non-default ports) and `enabled`. The incoming `request.url` authority and raw `Host` header must match; `X-Forwarded-Host` and `Forwarded` are ignored even behind a trusted proxy, so configure your proxy to preserve the public `Host` header.

**HTML instead of JSON.** Check middleware ordering in `src/start.ts` and remove any static files under `public/.well-known/` that Vite or Nitro could serve ahead of Start. Once deployed over HTTPS, you can verify your live origin with the [official validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate).

**Every route returns 500.** Look for `[tanstack-start-poppy]` and the offending field name in your server logs. Invalid options throw during initialization, which Start may defer until the first incoming request—smoke-test the built server with production settings before routing traffic to it.

**Wrong headers or stale discovery.** Keep session cookies off public discovery responses, include `Host` in your CDN cache key (appending to `Vary` rather than overwriting it), and purge cached documents after config changes. Managed responses send `Content-Type: application/json; charset=utf-8`, `X-Content-Type-Options: nosniff`, and `Vary: Host`:

- GET and HEAD return 200 with `Cache-Control: public, max-age=3600`. `If-None-Match: *` returns a bodyless 304 with the same cache policy.
- A non-wildcard `If-Match` fails first with 412. Other methods on published documents return 405 with `Allow: GET, HEAD`. Errors use `Cache-Control: no-store`.

## Development

Use Node 24 with the [conformance vectors](https://github.com/switchfrog/poppy-conformance) checked out at `../poppy-conformance`:

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run check:package
```

`check:package` checks the packed tarball with `publint --strict` and `attw`, then type-checks the ESM example and runs both ESM and CommonJS consumers.

## License

[MIT](LICENSE)
