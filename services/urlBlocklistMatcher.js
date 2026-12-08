const layers = Object.freeze(["system", "nginx", "cloudflare"]);
const methods = Object.freeze(["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"]);
const pathPattern = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/;
const protectedPath =
  /^\/(?:\.well-known\/url-blocklist-probe(?:\/|$)|api\/(?:admin|auth|bff\/v1\/admin|fragments\/admin)(?:\/|$)|api\/system\/(?:health|ready|csrf-token)\/?$|(?:admin|auth|login|forgot-password|reset-password|setup|socket\.io)(?:\/|$))/i;

function hostname(authority) {
  if (typeof authority !== "string" || authority.length > 260) return "";
  const match = /^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)\.?(?::([0-9]{1,5}))?$/i.exec(authority);
  if (!match || (match[2] && Number(match[2]) > 65535)) return "";
  const host = match[1].toLowerCase();
  return host.length <= 253 && host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ? host
    : "";
}

function validPath(path) {
  return (
    typeof path === "string" &&
    path.length <= 512 &&
    pathPattern.test(path) &&
    !/[\r\n]/.test(path) &&
    path.split("/").every(segment => segment !== "." && segment !== "..")
  );
}

function protectedRoute(path) {
  return path === "/" || protectedPath.test(path);
}

function requestPath(target) {
  if (typeof target !== "string") return "";
  const query = target.indexOf("?");
  return query === -1 ? target : target.slice(0, query);
}

const protectedAdvanced =
  /^\/(?:api|addons|account|wallet|checkout|payments?|webhooks?|callbacks?)(?:\/|$)|\/(?:webhooks?|hooks?|callbacks?|ipn)(?:\/|$)/i;

function v2Only(rule) {
  return !edgeCompatible(rule) || Boolean(rule.expiresAt);
}

function edgeCompatible(rule) {
  return (!rule.matchType || rule.matchType === "exact") && rule.caseSensitive !== false;
}

function validRulePath(path, matchType) {
  if (matchType === "wildcard") {
    if (typeof path !== "string") return false;
    const parts = path.split("/");
    return (
      parts.indexOf("*") >= 2 &&
      parts.filter(part => part === "*").length === 1 &&
      validPath(path.replace("*", "wildcard"))
    );
  }
  return ["exact", "prefix", undefined].includes(matchType) && validPath(path);
}

function protectedRule(rule) {
  if (protectedRoute(rule.path)) return true;
  if (!v2Only(rule)) return false;
  return protectedAdvanced.test(rule.path);
}

function active(rule, now) {
  return rule && (!rule.expiresAt || rule.expiresAt > now);
}

function append(index, path, rule) {
  let scope = index.get(path);
  if (!scope) index.set(path, (scope = new Map()));
  scope.set(rule.method, rule);
}

function compile(rules, whitelist = []) {
  const hosts = new Map();
  for (const rule of rules) {
    if (!rule.enabled || !rule.layers.includes("system")) continue;
    if (!hosts.has(rule.host)) hosts.set(rule.host, { legacy: new Map(), advanced: null, whitelist: new Map() });
    const host = hosts.get(rule.host);
    if (!v2Only(rule)) {
      append(host.legacy, rule.path, rule);
      continue;
    }
    if (!validRulePath(rule.path, rule.matchType) || protectedRule(rule)) continue;
    if (!host.advanced) {
      host.advanced = {
        exact: [new Map(), new Map()],
        wildcard: [new Map(), new Map()],
        prefix: [new Map(), new Map()]
      };
    }
    const fold = rule.caseSensitive === false;
    const index = host.advanced[rule.matchType || "exact"][Number(fold)];
    const expiresAt = rule.expiresAt ? new Date(rule.expiresAt).getTime() : 0;
    if (rule.expiresAt && !Number.isFinite(expiresAt)) continue;
    append(index, fold ? rule.path.toLowerCase() : rule.path, { ...rule, expiresAt });
  }
  for (const exception of whitelist) {
    const host = hosts.get(exception.host);
    if (host) append(host.whitelist, exception.path, exception);
  }
  return hosts;
}

function at(index, path, method, now) {
  const byMethod = index.get(path);
  const specific = byMethod?.get(method);
  if (active(specific, now)) return specific;
  const any = byMethod?.get("*");
  return active(any, now) ? any : null;
}

function matchAdvanced(index, path, method, now) {
  const folded = path.toLowerCase();
  const candidates = (kind, raw, lower) =>
    at(index[kind][0], raw, method, now) || at(index[kind][1], lower, method, now);
  const exact = candidates("exact", path, folded);
  if (exact) return exact;

  // Wildcards match one non-empty segment. Test each segment against the precompiled index.
  if (index.wildcard.some(map => map.size)) {
    let start = 1;
    for (let end = path.indexOf("/", start); start < path.length; end = path.indexOf("/", start)) {
      if (end === -1) end = path.length;
      const candidate = candidates(
        "wildcard",
        path.slice(0, start) + "*" + path.slice(end),
        folded.slice(0, start) + "*" + folded.slice(end)
      );
      if (candidate) return candidate;
      start = end + 1;
    }
  }
  // Look up segment boundaries from most specific to least specific.
  if (index.prefix.some(map => map.size)) {
    const exactPrefix = candidates("prefix", path, folded);
    if (exactPrefix) return exactPrefix;
    for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
      const withSlash = candidates("prefix", path.slice(0, end + 1), folded.slice(0, end + 1));
      const candidate = withSlash || candidates("prefix", path.slice(0, end), folded.slice(0, end));
      if (candidate) return candidate;
    }
  }
  return null;
}

let matcher = new Map();
function findMatch(host, method, target, table = matcher, now = Date.now()) {
  if (table.size === 0) return null;
  let path = requestPath(target);
  if (!path.startsWith("/")) {
    const absolute = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(path);
    if (!absolute) return null;
    host = absolute[1];
    path = absolute[2] || "/";
  }
  const indexes = table.get(hostname(host));
  if (!indexes || at(indexes.whitelist, path, method, now)) return null;
  const legacy = at(indexes.legacy, path, method, now);
  if (legacy || !indexes.advanced || !validPath(path) || protectedRule({ path, caseSensitive: false })) return legacy;
  return matchAdvanced(indexes.advanced, path, method, now);
}

function matches(host, method, target, table) {
  return Boolean(findMatch(host, method, target, table));
}

function install(table) {
  matcher = table;
}

module.exports = {
  edgeCompatible,
  compile,
  findMatch,
  hostname,
  install,
  layers,
  matches,
  methods,
  protectedRoute,
  protectedRule,
  requestPath,
  validPath,
  validRulePath,
  v2Only
};
