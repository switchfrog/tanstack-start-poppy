import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { poppy, type PoppyOptions } from "tanstack-start-poppy";

const organization = { name: "Example", domain: "example.test" };
const issuer = "https://auth.example.test";
const discovery = "/.well-known/poppy.json";
const metadata = "/.well-known/oauth-protected-resource";
const suite = JSON.parse(
  readFileSync(
    new URL("../../poppy-conformance/vectors/config-vectors.json", import.meta.url),
    "utf8",
  ),
);
assert.equal(suite.version, 1);
assert.ok(suite.vectors.length >= 50);
for (const { id, config, valid } of suite.vectors) {
  test(`poppy-conformance: ${id}`, () => {
    if (valid) poppy(config);
    else
      assert.throws(() => poppy(config), {
        name: "TypeError",
        message: /^\[tanstack-start-poppy\]/,
      });
  });
}

function request(
  handle: ReturnType<typeof poppy>,
  path: string,
  host = organization.domain,
  method = "GET",
) {
  return handle({
    request: new Request("https://example.test" + path, { method, headers: { host } }),
    next: () => new Response("app"),
  });
}

test("serializes a snapshot of all channels, separating OAuth scope metadata", async () => {
  const options = {
    organization,
    web: { browser_session_endpoint: "https://example.test/join", unscoped: true },
    apis: [{ type: "mcp", url: "https://example.test/mcp", description: "Catalog" }],
    tasks: { endpoint: "https://example.test/tasks" },
    agent: {
      protocols: [
        {
          type: "poppy",
          endpoint: "https://example.test/chat",
          access: "signed_in",
          description: "Support",
        },
      ],
    },
    supported_versions: { "0.9": "https://example.test/v0.9.json" },
    extensions: {
      "example.test/gift": [{ version: "1", info: { color: "red" } }],
    },
    oauth: {
      issuer,
      scopes_supported: ["orders"],
      scopes: { orders: "Read orders" },
      scope_hints: { orders: { changes: "none", personal_data: true } },
    },
  } satisfies PoppyOptions;
  const handle = poppy(options);
  const { oauth, ...doc } = structuredClone(options);
  const { scopes_supported, ...auth } = oauth;
  options.extensions["example.test/gift"][0].info.color = "blue";
  assert.deepEqual(await request(handle, discovery).json(), {
    ...doc,
    protocol_version: "1.0",
    auth,
  });
  assert.deepEqual(await request(handle, metadata).json(), {
    resource: "https://example.test",
    authorization_servers: [issuer],
    scopes_supported,
  });
});

test("app metadata by default, explicit issuerless 404 and disabled sign-in", async () => {
  for (const handle of [
    poppy({ organization }),
    poppy({ organization, oauth: { issuer }, manageOAuthRoute: false }),
  ]) {
    assert.equal(await request(handle, metadata).text(), "app");
    assert.equal(await request(handle, metadata + "/mcp").text(), "app");
  }
  const guest = poppy({ organization, manageOAuthRoute: true });
  const res = request(guest, metadata);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { error: "not_found" });
  assert.equal(await request(guest, metadata, organization.domain, "HEAD").text(), "");
  const disabled = poppy({ organization, oauth: { issuer, disabled: true, scopes_supported: [] } });
  assert.deepEqual((await request(disabled, discovery).json()).auth, { issuer, disabled: true });
  assert.deepEqual(await request(disabled, metadata).json(), {
    resource: "https://example.test",
    authorization_servers: [issuer],
  });
});

test("requires the original authority and URL to select the same document", () => {
  const handle = poppy({ organization, hosts: ["example.test", "example.test:8443"] });
  for (const host of [
    "example.test:8443:443",
    "example.test:8443",
    "example.test:0443",
    "",
    "preview.example.test",
  ]) {
    const res = request(handle, discovery, host);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.equal(request(handle, discovery, "EXAMPLE.TEST:443").status, 200);
});

test("alternate versions cannot point back to a public or rewritten discovery path", () => {
  for (const path of [
    discovery,
    metadata,
    "/shop" + discovery,
    "/shop" + metadata,
    "/%2ewell-known/poppy.json",
    "/.well-known/%70oppy.json?old",
    "/%73hop" + discovery,
  ]) {
    assert.throws(
      () =>
        poppy({
          organization,
          basepath: "/shop",
          manageOAuthRoute: true,
          supported_versions: { "0.9": "https://example.test" + path },
        }),
      /supported_versions/,
    );
  }
});

test("alternate versions must identify distinct documents, including with delegated metadata", () => {
  const configure = (supported_versions: Record<string, string>) =>
    poppy({ organization, supported_versions, oauth: { issuer }, manageOAuthRoute: false });
  const url = "https://example.test/old";
  for (const version of ["1.00", "01.0", "0.09"])
    assert.throws(() => configure({ [version]: url }), /supported_versions/);
  for (const duplicate of [url, "https://EXAMPLE.TEST/%6Fld"])
    assert.throws(() => configure({ "0.3": url, "0.4": duplicate }), /supported_versions/);
  assert.throws(
    () => configure({ "0.3": "https://example.test" + metadata }),
    /supported_versions/,
  );
  configure({ "0.3": url + "?v=3", "0.4": url + "?v=4" });
});

test("omits optional extension fields without accepting undefined inside JSON", async () => {
  const handle = poppy({
    organization,
    extensions: { "example.test/gift": [{ version: "1", endpoint: undefined, note: undefined }] },
  });
  assert.deepEqual((await request(handle, discovery).json()).extensions, {
    "example.test/gift": [{ version: "1" }],
  });
  assert.throws(
    () =>
      poppy({
        organization,
        extensions: { "example.test/gift": [{ version: "1", data: { note: undefined } }] },
      } as unknown as PoppyOptions),
    /data\.note/,
  );
});

test("wire names are ASCII; mediated sign-in fields use OAuth parameter syntax", () => {
  for (const name of [
    "example.test/café",
    "example.test/a\0b",
    "EXAMPLE.test/g",
    "example.test/a\x7f",
  ])
    assert.throws(
      () => poppy({ organization, extensions: { [name]: [{ version: "1" }] } }),
      /extensions/,
    );
  const mediated = (name: string, version = "1") =>
    poppy({
      organization,
      oauth: { issuer },
      extensions: {
        "mediated-sign-in": [
          { version, scopes: ["orders"], fields: [{ name, label: "Número", secret: false }] },
        ],
      },
    });
  for (const token of ["account number", "café", "account:1", "client_id"])
    assert.throws(() => mediated(token), /fields\.0\.name/);
  assert.throws(() => mediated("account", "01"), /version/);
  mediated("account.no_1-2");
});

test("preconditions apply only to existing documents and supported methods", async () => {
  const handle = poppy({ organization, manageOAuthRoute: true });
  function get(path: string, headers: Record<string, string>, method = "GET") {
    return handle({
      request: new Request("https://example.test" + path, { headers, method }),
      next: () => new Response("app"),
    });
  }
  const wildcard = { "If-None-Match": "*" };
  assert.equal(get(discovery, wildcard).body, null);
  assert.equal(get(discovery, wildcard, "HEAD").status, 304);
  assert.equal(get(discovery, { "If-Match": "*", "If-None-Match": '"old"' }).status, 200);
  assert.equal(get(discovery, wildcard, "POST").status, 405);
  assert.equal(get(metadata, wildcard).status, 404);
  assert.deepEqual(await get(discovery, { "If-Match": '"old"' }).json(), {
    error: "precondition_failed",
  });
  assert.equal(request(poppy({ organization, enabled: false }), discovery).status, 404);
});

test("Poppy conversation endpoints must support appending /{id}/messages", () => {
  for (const suffix of ["/", "?tenant=store"]) {
    const endpoint = "https://example.test/chat" + suffix;
    const protocol = { type: "poppy", endpoint, description: "Support" };
    assert.throws(() => poppy({ organization, agent: { protocols: [protocol] } }), /endpoint/);
    poppy({ organization, agent: { protocols: [{ ...protocol, type: "custom" }] } });
  }
});

test("hidden or inherited settings cannot silently re-enable discovery", () => {
  const hidden = Object.defineProperty({ organization }, "enabled", { value: false });
  const inherited = Object.assign(Object.create({ enabled: false }), { organization });
  for (const options of [hidden, inherited]) assert.throws(() => poppy(options), TypeError);
});

test("rejects ambiguous input before registering middleware", () => {
  for (const extra of [
    { hosts: [] },
    ...["999.999.999.999", "0177.0.0.1", "0.0.0.0", "127.1", "example.test:8443:443"].map(
      (host) => ({ hosts: [host] }),
    ),
    { basepath: "/../shop" },
    { oauth: { issuer: issuer + ":443" } },
    { apis: [{ type: "mcp", url: "https://example.test/mcp#frag", description: "Products" }] },
    { oauth: { issuer, scope_hints: { read: { changes: "none" } } } },
    { web: { unscoped: true } },
    { web: { toJSON: () => ({ disabled: true }) } },
    { extensions: { "example.test/foo": [{ version: "1", price: Infinity }] } },
    { extensions: { "example.test/foo": [{ version: "1" }, { version: "1" }] } },
    {
      agent: {
        protocols: [{ type: "poppy", endpoint: issuer, description: "Help", access: "signed_in" }],
      },
    },
  ])
    assert.throws(() => poppy({ organization, ...extra } as PoppyOptions), TypeError);
});
