const { createHash } = require("node:crypto");
const matcher = require("./urlBlocklistMatcher");
const { isProbePath } = require("./trafficClassification");

// Extra known probe paths qualify only after the application confirms no route matched.
const defaultUnmatchedProbes = new Set(["/xmlrpc.php", "/wp-login.php", "/wp-admin/install.php"]);
function safeAutomaticPath(path) {
  return (
    matcher.validPath(path) &&
    !matcher.protectedRoute(path) &&
    !/webhook|\/hooks(?:\/|$)|callback|ipn|payment|deposits|^\/api(?:\/|$)/i.test(path)
  );
}
function detectedPathAllowed(path, reason, settings) {
  if (!safeAutomaticPath(path)) return false;
  if (reason === "sensitive_probe") return isProbePath(path);
  if (reason === "approved_unmatched_path")
    return defaultUnmatchedProbes.has(path.toLowerCase()) || (settings.catalog || []).includes(path);
  return false;
}

const kind = "security.url_blocklist.delivery";
const lockKey = "security:url-blocklist";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const signature = rule => [rule.host, rule.path, rule.method].join(":");
const targetKey = ({ layer, host, target }) => [layer, host, target].join(":");
const layerRules = (rules, host, layer) =>
  rules
    .filter(rule => rule.enabled && rule.host === host && rule.layers.includes(layer))
    .map(rule => ({ path: rule.path, method: rule.method }))
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

function effectiveRules(rules, holds = []) {
  const byScope = new Map(rules.filter(rule => rule.enabled).map(rule => [signature(rule), rule]));
  for (const hold of holds) {
    const key = signature(hold);
    const rule = byScope.get(key);
    if (rule) byScope.set(key, { ...rule, layers: [...new Set([...rule.layers, ...hold.layers])] });
  }
  return [...byScope.values()];
}

function transitionHolds(before, after, holds = [], actor) {
  const previous = new Map(before.filter(rule => rule.enabled).map(rule => [signature(rule), rule]));
  const prior = new Map(holds.map(hold => [signature(hold), hold]));
  return after.flatMap(rule => {
    const key = signature(rule);
    const old = previous.get(key);
    if (!rule.enabled || !old) return [];
    const { host, path, method } = rule;
    const previousHold = prior.get(key);
    const retained = (previousHold?.layers || []).filter(layer => !rule.layers.includes(layer));
    const added = rule.layers.filter(layer => !old.layers.includes(layer));
    const removed = added.length ? old.layers.filter(layer => !rule.layers.includes(layer)) : [];
    const layers = [...new Set([...retained, ...removed])];
    const replacement = [...new Set([...(previousHold?.replacement || []), ...added])].filter(layer =>
      rule.layers.includes(layer)
    );
    return layers.length
      ? [{ host, path, method, layers, replacement, actor: added.length ? String(actor) : previousHold?.actor }]
      : [];
  });
}

function bindings(settings) {
  return settings.flatMap(item => [
    ...item.nginx.map(target => ({ layer: "nginx", host: item.host, target })),
    ...(item.zone ? [{ layer: "cloudflare", host: item.host, target: item.zone }] : [])
  ]);
}

function planIntents({ current, next, actor, forceHost, actorForTarget = () => actor }) {
  const before = effectiveRules(current.rules, current.holds);
  const after = effectiveRules(next.rules, next.holds);
  const previousTargets = new Set(bindings(current.automation || []).map(targetKey));
  const intents = new Map((current.intents || []).map(intent => [targetKey(intent), intent]));
  const changed = [];
  for (const binding of bindings(next.automation || [])) {
    const { host, layer } = binding;
    const key = targetKey(binding);
    const earlier = layerRules(before, host, layer);
    const later = layerRules(after, host, layer);
    if (
      same(earlier, later) &&
      !(later.length && !previousTargets.has(key)) &&
      !(forceHost === host && intents.has(key))
    )
      continue;
    const intent = {
      ...binding,
      revision: next._id,
      actor: String(actorForTarget(binding)),
      createdAt: next.createdAt || new Date()
    };
    intents.set(key, intent);
    changed.push(intent);
  }
  const allowed = new Set(bindings(next.automation || []).map(targetKey));
  return { changed, intents: [...intents.values()].filter(intent => allowed.has(targetKey(intent))) };
}

function jobKey(intent) {
  const id = createHash("sha256").update(targetKey(intent)).digest("hex");
  return kind + ":" + id + ":" + intent.revision;
}

function candidateAllowed(rule, settings, exclusions, rules) {
  const key = signature(rule);
  return (
    settings?.sensitiveEnabled &&
    !settings.paused &&
    detectedPathAllowed(rule.path, rule.reason, settings) &&
    !exclusions.includes(key) &&
    !rules.some(item => item.host === rule.host && item.path === rule.path)
  );
}

module.exports = {
  bindings,
  candidateAllowed,
  detectedPathAllowed,
  safeAutomaticPath,
  effectiveRules,
  jobKey,
  kind,
  layerRules,
  lockKey,
  planIntents,
  same,
  signature,
  targetKey,
  transitionHolds
};
