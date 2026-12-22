import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { test } from "node:test";
import { Miniflare } from "miniflare";
import { toNodeHandler } from "srvx/node";

const entry = new URL("../fixture/dist/server/server.js", import.meta.url);
const discovery = "/.well-known/poppy.json";
const metadata = "/.well-known/oauth-protected-resource";

async function checkRoutes(port: number) {
  function get(
    path: string,
    method = "GET",
    host = "example.test",
    headers: Record<string, string> = {},
  ) {
    return new Promise<Response>((resolve, reject) => {
      request(
        { hostname: "127.0.0.1", port, path, method, headers: { host, ...headers } },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("end", () =>
            resolve(
              new Response(res.statusCode === 304 ? null : body, {
                status: res.statusCode!,
                headers: res.headers as Record<string, string>,
              }),
            ),
          );
        },
      )
        .on("error", reject)
        .end();
    });
  }
  const response = await get(discovery);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "public, max-age=3600");
  assert.match(response.headers.get("vary")!, /\bHost\b/i);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await response.json()).organization.name, "Example");
  assert.equal((await (await get(metadata)).json()).resource, "https://example.test");
  const portHost = "port.example.test:80";
  assert.equal(
    (await (await get(discovery, "GET", portHost)).json()).organization.domain,
    portHost,
  );
  assert.equal(
    (await (await get(metadata, "GET", portHost)).json()).resource,
    `https://${portHost}`,
  );
  for (const host of ["port.example.test", "example.test:80"])
    assert.equal((await get(discovery, "GET", host)).status, 404);
  for (const path of [discovery, metadata, "/shop" + discovery]) {
    const unchanged = await get(path, "GET", "example.test", { "If-None-Match": "*" });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.headers.get("cache-control"), "public, max-age=3600");
    assert.match(unchanged.headers.get("vary")!, /\bHost\b/i);
    const mismatch = await get(path, "HEAD", "example.test", {
      "If-Match": '"missing"',
      "If-None-Match": "*",
    });
    assert.equal(mismatch.status, 412);
    assert.equal(mismatch.headers.get("cache-control"), "no-store");
  }
  const head = await get(metadata, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const post = await get(discovery, "POST");
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("cache-control"), "no-store");
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  assert.equal((await get(discovery, "GET", "preview.pages.dev")).status, 404);
  assert.equal((await (await get("/shop" + discovery)).json()).organization.name, "Store");
  assert.equal((await get("/shop" + discovery + "/")).status, 404);
  assert.equal((await (await get("/shop" + metadata)).json()).owner, "app");
  assert.equal(await (await get("/shop/mcp", "POST")).text(), "app MCP");
  assert.equal(await (await get("/shop" + metadata + "/mcp")).text(), "catch-all");
}

test("Start on Node: middleware, file routes and Router basepath", async (t) => {
  const { default: app } = await import(entry.href);
  const server = createServer(toNodeHandler(app.fetch)).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  await checkRoutes(address.port);
});

test("Start fetch handler on Cloudflare workerd", async (t) => {
  const worker = new Miniflare({
    host: "127.0.0.1",
    telemetry: { enabled: false },
    cf: false,
    workers: [
      {
        config: {
          name: "start",
          compatibilityDate: "2026-12-10",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "server.js",
            modules: { "server.js": { type: "esm", contents: readFileSync(entry, "utf8") } },
          },
        },
      },
    ],
  });
  t.after(() => worker.dispose());
  await checkRoutes(Number((await worker.ready).port));
});
