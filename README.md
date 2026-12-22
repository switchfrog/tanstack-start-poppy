# tanstack-start-poppy

Serve [Poppy 1.0 discovery](https://personalagentprotocol.org/docs/1.0/spec.md) and [OAuth protected resource metadata](https://www.rfc-editor.org/rfc/rfc9728) from TanStack Start. No runtime dependencies. You supply the services; this publishes the directions.

```sh
npm install tanstack-start-poppy
```

The middleware needs Start 1.140.2 or later. The React example uses `createCsrfMiddleware`, added in 1.168.0. Use Node 22.12+ or a Fetch runtime such as Cloudflare Workers.

In `src/start.ts`, put discovery **after** canonical host redirects and CORS, **before** sessions, authentication, locale redirects and catch-all routes. If you already have a `startInstance`, add `discovery` to its middleware list. Keep your CSRF protection.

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

Replace the name and domain. This advertises signed-out browsing at `/.well-known/poppy.json`.

**Already serving OAuth metadata?** Omit `manageOAuthRoute: true` here. Without an issuer, the default leaves `/.well-known/oauth-protected-resource` to your router. The example claims it to return a JSON 404. A 200 containing your homepage is a surprisingly common way to break discovery.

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

Expect `200` JSON with `"protocol_version":"1.0"` and `"web":{}` on `poppy.json`, and `404` JSON on `oauth-protected-resource`. Deploy both paths at the HTTPS origin root.

## Options

Only `organization` is required. Treat the declarations as public. Never put credentials here.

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

Pass these options to `poppy(options)`. The middleware doesn't issue tokens, run sign-in or verify sessions.

```ts
import type { PoppyOptions } from "tanstack-start-poppy";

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
```

The example serves `resource: "https://example.com"`, `authorization_servers: ["https://auth.example.com"]` and the listed scopes. Put the same origin, without a trailing slash, in the issuer's RFC 8414 `protected_resources`. Each scope hint describes the most consequential change allowed: `none`, `reversible` or `irreversible`.

Set `oauth.disabled: true` to retain the issuer without offering sign-in. If the app owns the metadata route, set `manageOAuthRoute: false` and put `scopes_supported` there instead. An MCP server with account access needs its own metadata with `resource: "https://example.com/mcp"` and the same issuer.

For browser sign-in, set `web.browser_session_endpoint` to your existing join URL. If it grants full account access, set `web.unscoped: true` and say so in `oauth.scopes["poppy:browser-sign-in"]`. For no browsing, set `web.disabled: true` with an API or agent and no join URL. Use HTTPS throughout. Omit queries and trailing slashes on browser join and Poppy conversation base URLs.

## Routing

Middleware serves the two paths at the origin root even if Router uses a basepath. If only `/shop` reaches Start, internally rewrite both public URLs to `/shop/.well-known/…` and set `basepath: "/shop"`. Don't redirect clients to that subpath.

Prefer file routes? Import `poppyRoute` and use `server: { handlers: { ANY: poppyRoute(options) } }` in `src/routes/[.]well-known.poppy[.]json.ts` and, if managed, `src/routes/[.]well-known.oauth-protected-resource.ts`. Pass Router's basepath in `options`. The brackets are literal.

## Troubleshooting

**Unexpected 404.** Check `hosts`, ports and `enabled`. The request URL and original `Host` must agree. Even with `trustProxy`, forward the public `Host` intact. The middleware ignores `X-Forwarded-Host` and `Forwarded`.

**HTML instead of JSON.** Check middleware order and remove matching files from `public/.well-known/`. Vite and Nitro can serve those before Start runs. Test your deployed HTTPS origin with the [official validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate).

**Every route returns 500.** Look for `[tanstack-start-poppy]` and a field name in server logs. Invalid options throw at setup, but Start can load `src/start.ts` on the first request. Smoke-test the built server with production settings before switching traffic.

**Wrong headers or stale discovery.** Keep cookies off public responses. Cache by host and path, append to `Vary` rather than replacing it, and purge after changes. Managed responses set `Content-Type: application/json; charset=utf-8`, `X-Content-Type-Options: nosniff` and `Vary: Host`.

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
