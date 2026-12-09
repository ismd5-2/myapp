const regex = require("./urlBlocklistRegex");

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
const nativeShare = /^\/share(?:\/|$)/i;

function v2Only(rule) {
  return !edgeCompatible(rule) || Boolean(rule.expiresAt);
}

function edgeCompatible(rule) {
  return (!rule.matchType || rule.matchType === "exact") && rule.caseSensitive !== false;
}

function wholeSegmentAt(path, star) {
  return path[star - 1] === "/" && (star === path.length - 1 || path[star + 1] === "/");
}

function partialWildcard(rule) {
  if (rule.matchType !== "wildcard" || typeof rule.path !== "string") return false;
  const star = rule.path.indexOf("*");
  return star > 0 && !wholeSegmentAt(rule.path, star);
}

function validRulePath(path, matchType) {
  if (matchType === "regex") return regex.valid(path);
  if (matchType === "wildcard") {
    if (typeof path !== "string") return false;
    const star = path.indexOf("*");
    if (star <= 0 || star !== path.lastIndexOf("*")) return false;
    const whole = wholeSegmentAt(path, star);
    // Older Fleet readers validate whole-segment wildcards using this literal.
    return (!whole || star > 1) && validPath(path.replace("*", whole ? "wildcard" : "x"));
  }
  return ["exact", "prefix", undefined].includes(matchType) && validPath(path);
}

function protectedRule(rule, includeNativeShare = true) {
  if (protectedRoute(rule.path)) return true;
  if (!v2Only(rule)) return false;
  return protectedAdvanced.test(rule.path) || (includeNativeShare && nativeShare.test(rule.path));
}

function active(rule, now) {
  return rule && (!rule.expiresAt || rule.expiresAt > now);
}

function append(index, path, rule) {
  let scope = index.get(path);
  if (!scope) index.set(path, (scope = new Map()));
  scope.set(rule.method, rule);
}

function appendPartialWildcard(index, path, rule) {
  const star = path.indexOf("*");
  const start = path.lastIndexOf("/", star) + 1;
  const slash = path.indexOf("/", star);
  const end = slash === -1 ? path.length : slash;
  const shape = path.slice(0, start) + "*" + path.slice(end);
  const prefix = path.slice(start, star);
  const suffix = path.slice(star + 1, end);
  let prefixes = index.get(shape);
  if (!prefixes) index.set(shape, (prefixes = new Map()));
  let group = prefixes.get(prefix);
  if (!group) prefixes.set(prefix, (group = { suffixes: new Map(), lengths: [] }));
  if (!group.lengths.includes(suffix.length)) {
    group.lengths.push(suffix.length);
    group.lengths.sort((a, b) => b - a);
  }
  append(group.suffixes, suffix, rule);
}

function compile(rules, whitelist = []) {
  if (!regex.withinLimits(rules)) throw new Error("url_blocklist_regex_limit");
  const hosts = new Map();
  for (const rule of rules) {
    if (!rule.enabled || !rule.layers.includes("system")) continue;
    if (!hosts.has(rule.host)) hosts.set(rule.host, { legacy: new Map(), advanced: null, whitelist: new Map() });
    const host = hosts.get(rule.host);
    if (!v2Only(rule)) {
      append(host.legacy, rule.path, rule);
      continue;
    }
    const pattern = rule.matchType === "regex" ? regex.compile(rule.path, rule.caseSensitive) : null;
    if (!(rule.matchType === "regex" ? pattern : validRulePath(rule.path, rule.matchType)) || protectedRule(rule))
      continue;
    if (!host.advanced) {
      host.advanced = {
        exact: [new Map(), new Map()],
        wildcard: [new Map(), new Map()],
        partial: [new Map(), new Map()],
        prefix: [new Map(), new Map()],
        regex: new Map()
      };
    }
    const fold = rule.caseSensitive === false;
    const expiresAt = rule.expiresAt ? new Date(rule.expiresAt).getTime() : 0;
    if (rule.expiresAt && !Number.isFinite(expiresAt)) continue;
    const key = fold ? rule.path.toLowerCase() : rule.path;
    const compiled = { ...rule, expiresAt };
    if (pattern) {
      let scoped = host.advanced.regex.get(pattern.prefix);
      if (!scoped) host.advanced.regex.set(pattern.prefix, (scoped = []));
      scoped.push({ rule: compiled, expression: pattern });
    } else if (partialWildcard(rule)) appendPartialWildcard(host.advanced.partial[Number(fold)], key, compiled);
    else append(host.advanced[rule.matchType || "exact"][Number(fold)], key, compiled);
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

function matchPartialWildcard(prefixes, segment, method, now) {
  if (!prefixes) return null;
  for (let length = segment.length - 1; length >= 0; length--) {
    const group = prefixes.get(segment.slice(0, length));
    if (!group) continue;
    for (const size of group.lengths) {
      // The star consumes at least one character and cannot span a slash.
      if (length + size >= segment.length) continue;
      const candidate = at(group.suffixes, size ? segment.slice(-size) : "", method, now);
      if (candidate) return candidate;
    }
  }
  return null;
}

function matchAdvanced(index, path, method, now) {
  const folded = path.toLowerCase();
  const candidates = (kind, raw, lower) =>
    at(index[kind][0], raw, method, now) || at(index[kind][1], lower, method, now);
  const exact = candidates("exact", path, folded);
  if (exact) return exact;

  if (index.wildcard.some(map => map.size) || index.partial.some(map => map.size)) {
    let start = 1;
    for (let end = path.indexOf("/", start); start < path.length; end = path.indexOf("/", start)) {
      if (end === -1) end = path.length;
      const raw = path.slice(0, start) + "*" + path.slice(end);
      const lower = folded.slice(0, start) + "*" + folded.slice(end);
      const candidate =
        matchPartialWildcard(index.partial[0].get(raw), path.slice(start, end), method, now) ||
        matchPartialWildcard(index.partial[1].get(lower), folded.slice(start, end), method, now) ||
        candidates("wildcard", raw, lower);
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
  if (index.regex.size) {
    const end = folded.indexOf("/", 1);
    const prefix = end === -1 ? "" : folded.slice(1, end);
    const match = index.regex
      .get(prefix)
      ?.find(
        ({ rule, expression }) =>
          (rule.method === method || rule.method === "*") && active(rule, now) && expression.test(path)
      );
    if (match) return match.rule;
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
  partialWildcard,
  protectedRoute,
  protectedRule,
  requestPath,
  validPath,
  validRulePath,
  v2Only
};
