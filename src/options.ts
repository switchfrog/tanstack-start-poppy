const discoveryPath = "/.well-known/poppy.json";
const metadataPath = "/.well-known/oauth-protected-resource";

type Json = string | number | boolean | null | readonly Json[] | { [key: string]: Json };
interface Extension {
  version: string;
  endpoint?: string | undefined;
  [key: string]: Json | undefined;
}
interface Protocol {
  type: string;
  endpoint: string;
  description: string;
  access?: "session" | "signed_in" | undefined;
}
type Host = string & { readonly __host: unique symbol };
type Https = string & { readonly __https: unique symbol };
interface Api {
  /** The protocol the endpoint implements. */
  type: "openapi" | "mcp";
  /** Absolute HTTPS URL of the schema or MCP server. */
  url: string;
  /** What the Personal Agent can do here. */
  description: string;
}

interface ScopeHint {
  /** Most consequential action allowed by this scope. */
  changes: "none" | "reversible" | "irreversible";
  /** Whether any action shows or changes personal data. */
  personal_data: boolean;
}

interface OAuth {
  /** Exact HTTPS issuer identifier, without query or fragment. */
  issuer: string;
  /** Keep issuer identity but offer no agent sign-in. */
  disabled?: boolean | undefined;
  /** Scope tokens in managed RFC 9728 metadata. */
  scopes_supported?: readonly string[] | undefined;
  /** Descriptions for scopes not already described by OpenAPI. */
  scopes?: Record<string, string> | undefined;
  /** Optional consequences for each scope, published alongside descriptions. */
  scope_hints?: Record<string, ScopeHint> | undefined;
}

/** Public Poppy 1.0 declarations. Never put credentials in these options. */
export interface PoppyOptions {
  protocol_version?: "1.0" | undefined;
  supported_versions?: Record<string, string> | undefined;
  agent?: { protocols: readonly Protocol[] } | undefined;
  tasks?: { endpoint: string } | undefined;
  extensions?: Record<string, readonly Extension[]> | undefined;
  /** Company identity. */
  organization: {
    /** Public display name. */
    name: string;
    /** Exact host without scheme, path or :443. */
    domain: string;
    /** Absolute HTTPS logo URL. */
    logo_uri?: string | undefined;
  };
  /** Serve discovery. Defaults to true. */
  enabled?: boolean | undefined;
  /** Exact hosts, replacing the organization domain. */
  hosts?: readonly string[] | undefined;
  /** Defaults to the origin root, independently of the router basepath. */
  basepath?: string | undefined;
  /** Defaults to true with an issuer, false otherwise. Set true for a managed issuerless 404. */
  manageOAuthRoute?: boolean | undefined;
  /** Defaults to signed-out browsing. */
  web?:
    | {
        /** Request API-only access; requires an API or agent and no browser join. */
        disabled?: boolean | undefined;
        /** Browser sign-in grants full account access. Requires browser join. */
        unscoped?: boolean | undefined;
        /** HTTPS base URL of your existing browser join flow. */
        browser_session_endpoint?: string | undefined;
      }
    | undefined;
  /** Existing Session-aware APIs, each with an HTTPS URL and short description. */
  apis?: readonly Api[] | undefined;
  /** Existing issuer. Without one the managed RFC 9728 route returns 404. */
  oauth?: OAuth | undefined;
}

function invalid(field: string, message: string): never {
  throw new TypeError(`[tanstack-start-poppy] ${field}: ${message}`);
}

// A getter or hidden field could serialize differently from the value we validated.
function dataProperties(value: object, path: string, allowed?: string[]) {
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor)) {
      invalid(path, "expected ordinary enumerable data properties");
    }
    if (allowed && !allowed.includes(key))
      invalid(`${path}.${key}`, `expected one of ${allowed.join(", ")}`);
  }
}

function fields(
  value: unknown,
  path: string,
  keys?: string[],
): asserts value is Record<string, unknown> {
  if (
    typeof value !== "object" ||
    value === null ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    invalid(path, "expected an object");
  dataProperties(value, path, keys);
}

function flag(value: unknown, path: string) {
  if (value !== undefined && typeof value !== "boolean") invalid(path, "expected true or false");
  return value;
}

function text(value: unknown, path: string) {
  if (typeof value !== "string" || !value.trim()) invalid(path, "expected non-empty text");
  return value.trim();
}

// URL normalizes legacy IPv4 spellings and default ports before we can reject them.
function authority(value: unknown): Host | undefined {
  if (typeof value !== "string") return;
  if (!/^[a-z0-9.-]+(?::[1-9]\d{0,4})?$/i.test(value)) return;
  const lower = value.toLowerCase();
  const [name] = lower.split(":");
  if (name.length > 253 || !name.includes(".") || name === "0.0.0.0") return;
  if (!name.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))
    return;
  if (URL.parse("https://" + lower)?.host !== lower) return;
  return lower as Host;
}

function host(value: unknown, path: string) {
  return authority(value) ?? invalid(path, "expected a dotted host without a scheme or :443");
}

function list(
  value: unknown,
  path: string,
  allowEmpty = false,
): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    invalid(path, "expected an array");
  dataProperties(value, path);
  if (Object.keys(value).length !== value.length || value.includes(undefined))
    invalid(path, "expected an array without missing items");
  if (!allowEmpty && !value.length) invalid(path, "expected at least one entry");
}

function parseHttps(value: unknown, path: string, base = false) {
  if (typeof value !== "string" || !value.startsWith("https://"))
    invalid(path, "use an absolute https:// URL");
  const domain = authority(value.slice(8).split(/[/?#]/, 1)[0]);
  if (!domain) invalid(path, "use a dotted hostname or canonical IPv4 without credentials or :443");
  // URL accepts malformed escapes and silently resolves dot segments.
  if (/[^a-z0-9._~:/?@!$&'()*+,;=%-]|%(?![a-f0-9]{2})/i.test(value))
    invalid(path, "remove fragments and percent-encode invalid URL characters");
  if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(value.split("?", 1)[0]))
    invalid(path, "remove dot segments");
  if (base && value.includes("?")) invalid(path, "remove the query");
  return { url: value as Https, domain };
}

function https(value: unknown, path: string, base = false) {
  return parseHttps(value, path, base).url;
}

function scopeToken(token: unknown, path: string) {
  if (typeof token !== "string" || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(token))
    invalid(path, "expected an OAuth scope token");
  return token;
}

function scopeMap<T>(
  values: Record<string, T> | undefined,
  path: string,
  parse: (value: T, field: string) => T,
) {
  if (values === undefined) return;
  fields(values, path);
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      scopeToken(key, path),
      parse(value, `${path}.${key}`),
    ]),
  );
}

function parseOAuth(oauth: OAuth, managed: boolean) {
  fields(oauth, "oauth", ["issuer", "disabled", "scopes_supported", "scopes", "scope_hints"]);
  const disabled = flag(oauth.disabled, "oauth.disabled");
  const supported = oauth.scopes_supported;
  if (supported !== undefined) {
    list(supported, "oauth.scopes_supported", true);
    if (supported.length && !managed)
      invalid("oauth.scopes_supported", "requires managed OAuth metadata");
  }
  const scopes = supported?.map((token, i) => scopeToken(token, `oauth.scopes_supported.${i}`));
  return {
    scopes_supported: scopes?.length ? [...new Set(scopes)] : undefined,
    auth: {
      issuer: https(oauth.issuer, "oauth.issuer", true),
      disabled,
      scopes: scopeMap(oauth.scopes, "oauth.scopes", text),
      scope_hints: scopeMap(oauth.scope_hints, "oauth.scope_hints", (hint, path) => {
        fields(hint, path, ["changes", "personal_data"]);
        const { changes, personal_data } = hint;
        if (!["none", "reversible", "irreversible"].includes(changes))
          invalid(`${path}.changes`, "expected none, reversible or irreversible");
        if (typeof personal_data !== "boolean")
          invalid(`${path}.personal_data`, "expected true or false");
        return { changes, personal_data };
      }),
    },
  };
}

const standard = new Set([
  "browser-control",
  "disclosures",
  "links",
  "mediated-sign-in",
  "operations",
  "ucp",
]);
const reserved = new Set([
  "grant_type",
  "scope",
  "client_id",
  "client_secret",
  "client_assertion",
  "client_assertion_type",
  "resource",
  "sign_in_id",
  "one_time_code",
]);

// JSON.stringify drops unsupported values, coerces non-finite numbers and invokes toJSON.
function parseJson(value: unknown, path: string, ancestors = new Set<object>()): Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object" || ancestors.has(value)) invalid(path, "expected acyclic JSON");
  ancestors.add(value);
  let result: Json;
  if (Array.isArray(value)) {
    list(value, path, true);
    result = value.map((item, index) => parseJson(item, `${path}.${index}`, ancestors));
  } else {
    fields(value, path);
    result = jsonFields(value, path, ancestors);
  }
  ancestors.delete(value);
  return result;
}

function jsonFields(
  values: Record<string, unknown>,
  path: string,
  ancestors = new Set<object>(),
): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      parseJson(value, `${path}.${key}`, ancestors),
    ]),
  );
}

function mediatedFields(value: unknown, path: string) {
  list(value, path);
  const names = new Set<string>();
  return value.map((field, i) => {
    const key = `${path}.${i}`;
    fields(field, key);
    const { name: rawName, label: rawLabel, secret, ...extra } = field;
    const name = text(rawName, key + ".name");
    if (!/^[a-z0-9._-]+$/i.test(name) || reserved.has(name) || names.has(name) || name !== rawName)
      invalid(key + ".name", "use a unique, non-reserved sign-in parameter");
    names.add(name);
    const label = text(rawLabel, key + ".label");
    if (typeof secret !== "boolean") invalid(key + ".secret", "expected a boolean");
    return { ...jsonFields(extra, key), name, label, secret };
  });
}

function parseExtensions(extensions: PoppyOptions["extensions"], signIn: boolean, join: boolean) {
  if (extensions === undefined) return;
  fields(extensions, "extensions");
  return Object.fromEntries(
    Object.entries(extensions).map(([name, entries]) => {
      const path = "extensions." + name;
      if (!standard.has(name)) {
        // RFC 9651 strings in Poppy-Extensions only carry printable ASCII.
        const domain = /^([^/:]+)\/[\x21-\x7e]+$/.exec(name)?.[1];
        if (!domain || authority(domain) !== domain)
          invalid(path, "use a lowercase domain and / followed by an ASCII name");
      }
      list(entries, path);
      if (name === "mediated-sign-in" && !signIn) invalid(path, "requires an enabled issuer");
      const seen = new Set<string>();
      const versions = entries.map((entry, i) => {
        const key = `${path}.${i}`;
        fields(entry, key);
        const { version: rawVersion, endpoint: rawEndpoint, ...data } = entry;
        for (const field of Object.keys(data)) if (data[field] === undefined) delete data[field];
        const version = text(rawVersion, key + ".version");
        if (version !== rawVersion || !/^(?:0|[1-9]\d*)$/.test(version) || seen.has(version))
          invalid(key + ".version", "expected a unique major version");
        seen.add(version);
        const endpoint =
          rawEndpoint === undefined ? undefined : https(rawEndpoint, key + ".endpoint");
        if (
          !join &&
          ((name === "operations" && endpoint) || (name === "browser-control" && version === "1"))
        ) {
          invalid(key, "requires web.browser_session_endpoint");
        }
        if (name !== "mediated-sign-in" || version !== "1")
          return { version, endpoint, ...jsonFields(data, key) };
        const { scopes, fields: inputs, ...extra } = data;
        list(scopes, key + ".scopes");
        return {
          version,
          endpoint,
          ...jsonFields(extra, key),
          scopes: scopes.map((token, j) => scopeToken(token, `${key}.scopes.${j}`)),
          fields: mediatedFields(inputs, key + ".fields"),
        };
      });
      return [name, versions];
    }),
  );
}

function parseAgent(agent: PoppyOptions["agent"], signIn: boolean) {
  if (agent === undefined) return;
  fields(agent, "agent", ["protocols"]);
  const { protocols } = agent;
  list(protocols, "agent.protocols");
  return {
    protocols: protocols.map((protocol, i) => {
      const path = `agent.protocols.${i}`;
      fields(protocol, path, ["type", "endpoint", "description", "access"]);
      const type = text(protocol.type, path + ".type");
      const access = protocol.access;
      if (access !== undefined && (type !== "poppy" || !["session", "signed_in"].includes(access)))
        invalid(path + ".access", "expected session or signed_in for poppy");
      if (access === "signed_in" && !signIn)
        invalid(path + ".access", "requires an enabled issuer");
      const endpoint = https(protocol.endpoint, path + ".endpoint", type === "poppy");
      if (type === "poppy" && endpoint.endsWith("/"))
        invalid(path + ".endpoint", "remove the trailing slash before conversation paths");
      return {
        type,
        endpoint,
        description: text(protocol.description, path + ".description"),
        access,
      };
    }),
  };
}

function parseVersions(
  versions: PoppyOptions["supported_versions"],
  hosts: Set<Host>,
  reserved: string[],
) {
  if (versions === undefined) return;
  fields(versions, "supported_versions");
  const targets = new Set<string>();
  return Object.fromEntries(
    Object.entries(versions).map(([version, value]) => {
      const key = "supported_versions." + version;
      if (version === "1.0" || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version))
        invalid(key, "expected another major.minor version");
      const { url, domain } = parseHttps(value, key);
      if (hosts.size !== 1 || !hosts.has(domain))
        invalid(key, "links must match the single serving host");
      // URL preserves escaped unreserved characters, so aliases could hide a reserved or duplicate path.
      const suffix = url.slice(8 + domain.length).replace(/%[\da-f]{2}/gi, (escape) => {
        const char = String.fromCharCode(parseInt(escape.slice(1), 16));
        return /[\w.~-]/.test(char) ? char : escape.toUpperCase();
      });
      const target = suffix.startsWith("/") ? suffix : "/" + suffix;
      if (reserved.includes(target.split("?", 1)[0]) || targets.has(target))
        invalid(key, "choose a separate version document");
      targets.add(target);
      return [version, url];
    }),
  );
}

export function parseOptions(options: PoppyOptions) {
  fields(options, "poppy", [
    "organization",
    "agent",
    "tasks",
    "extensions",
    "protocol_version",
    "supported_versions",
    "enabled",
    "basepath",
    "hosts",
    "manageOAuthRoute",
    "web",
    "apis",
    "oauth",
  ]);
  const {
    organization,
    web = {},
    oauth,
    apis,
    agent,
    tasks,
    extensions,
    supported_versions,
    hosts: configuredHosts,
    protocol_version = "1.0",
  } = options;
  const manageOAuthRoute =
    flag(options.manageOAuthRoute, "manageOAuthRoute") ?? oauth !== undefined;
  const { basepath = "" } = options;
  // URL silently collapses dot segments; accept only literal mount points.
  if (typeof basepath !== "string" || !/^(?:\/(?!\.{1,2}(?:\/|$))[\w.~-]+)*\/?$/.test(basepath))
    invalid("basepath", "use a path like /shop");
  fields(organization, "organization", ["name", "domain", "logo_uri"]);
  if (protocol_version !== "1.0") invalid("protocol_version", "expected 1.0");
  const defaultDomain = host(organization.domain, "organization.domain");
  if (configuredHosts !== undefined) list(configuredHosts, "hosts");
  const hosts = new Set(configuredHosts?.map((h, i) => host(h, `hosts.${i}`)) ?? [defaultDomain]);
  const base = basepath.replace(/\/$/, "");
  const discovery = base + discoveryPath;
  const metadata = manageOAuthRoute ? base + metadataPath : undefined;
  const versions = parseVersions(
    supported_versions,
    hosts,
    metadata || oauth
      ? [discoveryPath, discovery, metadataPath, base + metadataPath]
      : [discoveryPath, discovery],
  );
  const name = text(organization.name, "organization.name");
  const logo = organization.logo_uri;
  const logo_uri = logo === undefined ? undefined : https(logo, "organization.logo_uri");
  fields(web, "web", ["disabled", "unscoped", "browser_session_endpoint"]);
  const disabled = flag(web.disabled, "web.disabled");
  const unscoped = flag(web.unscoped, "web.unscoped");
  const join = web.browser_session_endpoint;
  const endpoint =
    join === undefined ? undefined : https(join, "web.browser_session_endpoint", true);
  if (endpoint?.endsWith("/")) invalid("web.browser_session_endpoint", "remove the trailing slash");
  if (apis !== undefined) list(apis, "apis", true);
  if (disabled && (endpoint || (!agent && !apis?.length)))
    invalid("web.disabled", "list an API or agent and remove browser_session_endpoint");
  if (unscoped && !endpoint) invalid("web.unscoped", "set web.browser_session_endpoint");
  const interfaces = apis?.map((api, i) => {
    const path = `apis.${i}`;
    fields(api, path, ["type", "url", "description"]);
    const { type } = api;
    if (type !== "openapi" && type !== "mcp") invalid(`${path}.type`, "expected openapi or mcp");
    return {
      type,
      url: https(api.url, `${path}.url`),
      description: text(api.description, `${path}.description`),
    };
  });
  const { auth, scopes_supported } = oauth === undefined ? {} : parseOAuth(oauth, manageOAuthRoute);
  const signIn = !!auth && !auth.disabled;
  const companyAgent = parseAgent(agent, signIn);
  if (tasks !== undefined) fields(tasks, "tasks", ["endpoint"]);
  const taskService =
    tasks === undefined ? undefined : { endpoint: https(tasks.endpoint, "tasks.endpoint") };
  const features = parseExtensions(extensions, signIn, !!endpoint);
  const documents = new Map<
    string,
    { readonly discovery: string; readonly metadata: string | undefined }
  >();
  if (flag(options.enabled, "enabled") !== false)
    for (const domain of hosts) {
      const pair = {
        discovery: JSON.stringify({
          protocol_version,
          supported_versions: versions,
          organization: { name, domain, logo_uri },
          web: { disabled, unscoped, browser_session_endpoint: endpoint },
          apis: interfaces?.length ? interfaces : undefined,
          auth,
          agent: companyAgent,
          tasks: taskService,
          extensions: features,
        }),
        metadata:
          manageOAuthRoute && auth
            ? JSON.stringify({
                resource: `https://${domain}`,
                authorization_servers: [auth.issuer],
                scopes_supported,
              })
            : undefined,
      };
      documents.set(domain, pair);
      if (!domain.includes(":")) documents.set(`${domain}:443`, pair);
    }
  return { documents, discovery, metadata } as const;
}
