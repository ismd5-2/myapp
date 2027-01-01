const AppError = require("./appError");
const config = require("./config");
const matcher = require("./urlBlocklistMatcher");
const regex = require("./urlBlocklistRegex");
const capacity = require("./urlBlocklistCapacity");
const flags = require("./featureFlags");

const sampleId = "xmlrpc-example";

function configuredSwitch(environment, key) {
  const value = process.env[environment];
  return value === undefined ? flags.enabled("url_blocklist." + key) : value === "true";
}

const advancedPolicyEnabled = () => configuredSwitch("URL_BLOCKLIST_V2_POLICY", "advanced_policy");
const edgeReviewEnabled = () => configuredSwitch("URL_BLOCKLIST_V2_EDGE_RECONCILE", "edge_reconciliation");

function managedHosts() {
  const hosts = new Set();
  for (const value of [config.get("site_url"), process.env.APP_URL]) {
    try {
      const url = new URL(value);
      const host = matcher.hostname(url.hostname);
      if (["http:", "https:"].includes(url.protocol) && host) hosts.add(host);
    } catch {}
  }
  return [...hosts].sort();
}

function initialRules() {
  const [host] = managedHosts();
  return host
    ? [{ id: sampleId, host, path: "/xmlrpc.php", method: "*", layers: ["system"], note: "", enabled: false }]
    : [];
}

function extract(raw, selected, preview = false, matchType) {
  if (matchType === "regex" && !preview) {
    if (!matcher.validRulePath(raw, matchType)) invalid();
    if (!managedHosts().includes(selected)) throw new AppError(400, "url_blocklist.host_invalid");
    return { host: selected, path: raw };
  }
  if (typeof raw !== "string" || raw.length > 2048 || /[\u0000-\u0020\u007f\\#]/.test(raw)) invalid();
  let host = selected || "";
  let path = raw;
  if (!raw.startsWith("/")) {
    // Split the authority without WHATWG URL dot-segment or percent normalization.
    const full = /^https?:\/\/([^/?#]+)([/?][^#]*)?$/i.exec(raw);
    if (!full) invalid();
    const authority = matcher.hostname(full[1]);
    if (!authority || (host && authority !== host)) invalid();
    host = authority;
    path = full[2]?.startsWith("?") ? "/" + full[2] : full[2] || "/";
  }
  if (!managedHosts().includes(host)) throw new AppError(400, "url_blocklist.host_invalid");
  if (preview) {
    path = matcher.requestPath(path);
    if (!path.startsWith("/") || path.startsWith("//") || path.length > 1024) invalid();
  } else if (!matcher.validRulePath(path, matchType)) invalid();
  return { host, path };
}

function invalid() {
  throw new AppError(400, "errors.validation");
}

function ruleInput(input, id) {
  const { matchType = "exact", caseSensitive = true, expiresAt = null } = input;
  const { host, path } = extract(input.path, input.host, false, matchType);
  const method = input.method ?? "*";
  const layers = input.layers ?? ["system"];
  const note = input.note ?? "";
  const enabled = input.enabled ?? false;
  if (
    !matcher.methods.includes(method) ||
    !Array.isArray(layers) ||
    layers.length < 1 ||
    new Set(layers).size !== layers.length ||
    layers.some(layer => !matcher.layers.includes(layer)) ||
    typeof note !== "string" ||
    note.length > 500 ||
    typeof enabled !== "boolean" ||
    typeof caseSensitive !== "boolean" ||
    (expiresAt !== null &&
      (typeof expiresAt !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expiresAt) ||
        !Number.isFinite(Date.parse(expiresAt))))
  )
    invalid();
  return {
    id,
    host,
    path,
    method,
    layers: matcher.layers.filter(layer => layers.includes(layer)),
    note,
    enabled,
    ...(matchType !== "exact" ? { matchType } : {}),
    ...(caseSensitive === false ? { caseSensitive } : {}),
    ...(expiresAt ? { expiresAt: new Date(expiresAt) } : {})
  };
}

function assertLayerCapability(rule) {
  if (!matcher.edgeCompatible(rule) && rule.layers.some(layer => layer !== "system"))
    throw new AppError(400, "url_blocklist.unsupported_edge_rule");
}

function ruleIndex(hosts) {
  const paths = new Map();
  const folded = new Map();
  const overlaps = (methods, method) => methods?.has("*") || methods?.has(method) || (method === "*" && methods?.size);
  return rule => {
    if (matcher.protectedRule(rule)) throw new AppError(400, "url_blocklist.protected");
    assertLayerCapability(rule);
    if (rule.enabled && !hosts.includes(rule.host)) throw new AppError(400, "url_blocklist.host_invalid");
    const key = rule.host + ":" + rule.path;
    const foldKey = rule.host + ":" + (rule.matchType || "exact") + ":" + rule.path.toLowerCase();
    const seen = paths.get(key) || new Set();
    const bucket = rule.caseSensitive === false ? folded.get(foldKey) || new Set() : null;
    if (overlaps(seen, rule.method) || overlaps(bucket, rule.method)) throw new AppError(409, "url_blocklist.overlap");
    seen.add(rule.method);
    paths.set(key, seen);
    if (bucket) {
      bucket.add(rule.method);
      folded.set(foldKey, bucket);
    }
  };
}

function validate(rules, limits) {
  if (!regex.withinLimits(rules)) throw new AppError(409, "url_blocklist.regex_limit");
  capacity.validate(rules, limits);
  rules.forEach(ruleIndex(managedHosts()));
}

function assertWhitelist(rules, whitelist = []) {
  for (const exception of whitelist) {
    if (
      rules.some(
        rule =>
          rule.host === exception.host &&
          rule.path === exception.path &&
          (rule.method === exception.method || rule.method === "*" || exception.method === "*") &&
          rule.layers.some(layer => layer !== "system")
      )
    )
      throw new AppError(409, "url_blocklist.unsupported_edge_rule");
  }
}

module.exports = {
  initialRules,
  managedHosts,
  extract,
  invalid,
  ruleInput,
  assertLayerCapability,
  validate,
  advancedPolicyEnabled,
  configuredSwitch,
  ruleIndex,
  edgeReviewEnabled,
  assertWhitelist
};
