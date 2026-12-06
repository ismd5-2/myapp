const layers = Object.freeze(["system", "nginx", "cloudflare"]);
const methods = Object.freeze(["*", "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"]);
const pathPattern = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/;
const protectedPath =
  /^\/(?:\.well-known\/quangit-url-blocklist(?:\/|$)|api\/(?:admin|auth|bff\/v1\/admin|fragments\/admin)(?:\/|$)|api\/system\/(?:health|ready|csrf-token)\/?$|(?:admin|auth|login|forgot-password|reset-password|setup|socket\.io)(?:\/|$))/i;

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

function compile(rules) {
  const hosts = new Map();
  for (const rule of rules) {
    if (!rule.enabled || !rule.layers.includes("system")) continue;
    if (!hosts.has(rule.host)) hosts.set(rule.host, new Map());
    const paths = hosts.get(rule.host);
    if (!paths.has(rule.path)) paths.set(rule.path, new Set());
    paths.get(rule.path).add(rule.method);
  }
  return hosts;
}

let matcher = new Map();
function matches(host, method, target, table = matcher) {
  if (table.size === 0) return false;
  let path = requestPath(target);
  if (!path.startsWith("/")) {
    const absolute = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(path);
    if (!absolute) return false;
    host = absolute[1];
    path = absolute[2] || "/";
  }
  const allowed = table.get(hostname(host))?.get(path);
  return Boolean(allowed && (allowed.has("*") || allowed.has(method)));
}

function install(table) {
  matcher = table;
}

module.exports = {
  compile,
  hostname,
  install,
  layers,
  matches,
  methods,
  protectedRoute,
  requestPath,
  validPath
};
