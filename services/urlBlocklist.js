const crypto = require("node:crypto");
const Snapshot = require("../models/UrlBlocklistSnapshot");
const Delivery = require("../models/UrlBlocklistDelivery");
const AppError = require("./appError");
const audit = require("./audit");
const cache = require("./cache");
const config = require("./config");
const logger = require("./logger");
const lock = require("./operationLock");
const matcher = require("./urlBlocklistMatcher");
const edge = require("./urlBlocklistEdge");
const cloudflareDelivery = require("./urlBlocklistCloudflare");
const nginxDelivery = require("./urlBlocklistNginx");

const namespace = "security-url-blocklist";
const maxRules = 250;
const sampleId = "xmlrpc-example";
const empty = { _id: 0, rules: [] };
let required = false;
let verified = -1;
let checkedAt = null;
let lastError = "";
let degraded = false;
let checking;
let timer;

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

function extract(raw, selected, preview = false) {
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
  } else if (!matcher.validPath(path)) invalid();
  return { host, path };
}

function invalid() {
  throw new AppError(400, "errors.validation");
}

function ruleInput(input, id) {
  const { host, path } = extract(input.path, input.host);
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
    typeof enabled !== "boolean"
  )
    invalid();
  return { id, host, path, method, layers: matcher.layers.filter(layer => layers.includes(layer)), note, enabled };
}

function validate(rules) {
  if (rules.length > maxRules) invalid();
  const hosts = managedHosts();
  const paths = new Map();
  for (const rule of rules) {
    if (matcher.protectedRoute(rule.path)) throw new AppError(400, "url_blocklist.protected");
    if (rule.enabled && !hosts.includes(rule.host)) throw new AppError(400, "url_blocklist.host_invalid");
    const key = rule.host + ":" + rule.path;
    const seen = paths.get(key) || new Set();
    if (seen.has("*") || seen.has(rule.method) || (rule.method === "*" && seen.size)) {
      throw new AppError(409, "url_blocklist.overlap");
    }
    seen.add(rule.method);
    paths.set(key, seen);
  }
}

async function head() {
  return (await Snapshot.findOne().sort({ _id: -1 }).lean().maxTimeMS(1500)) || { ...empty, rules: initialRules() };
}

function snapshotKey(revision, cacheKey) {
  return revision + ":" + cacheKey;
}

async function readSnapshot({ _id, cacheKey }) {
  if (_id === 0) return empty;
  return cache.remember(namespace, snapshotKey(_id, cacheKey), async () => {
    const row = await Snapshot.findOne({ _id, cacheKey }).select("rules").lean().maxTimeMS(1500);
    if (!row) throw new Error("url_blocklist_snapshot_missing");
    return row;
  });
}

function adopt(row) {
  if (row._id <= verified) return;
  if (
    !Array.isArray(row.rules) ||
    row.rules.length > maxRules ||
    row.rules.some(
      rule =>
        !matcher.validPath(rule.path) ||
        matcher.protectedRoute(rule.path) ||
        matcher.hostname(rule.host) !== rule.host ||
        !rule.host ||
        !matcher.methods.includes(rule.method) ||
        !Array.isArray(rule.layers)
    )
  )
    throw new Error("url_blocklist_snapshot_invalid");
  matcher.install(matcher.compile(row.rules));
  verified = row._id;
  checkedAt = new Date();
}

function reconcile() {
  if (checking) return checking;
  checking = (async () => {
    try {
      const desired =
        (await Snapshot.findOne().sort({ _id: -1 }).select("_id cacheKey").lean().maxTimeMS(1500)) || empty;
      if (desired._id > verified) {
        const row = await readSnapshot(desired);
        if (row._id !== desired._id) throw new Error("url_blocklist_revision_mismatch");
        adopt(row);
      }
      degraded = cache.stats().fallback;
      checkedAt = new Date();
      lastError = "";
    } catch (error) {
      if (!lastError) logger.warn("security.url_blocklist_sync_failed", { error });
      lastError = "sync_failed";
      throw error;
    }
  })().finally(() => {
    checking = null;
  });
  return checking;
}

cache.configure(namespace, { ttlMs: 3600000, maxEntries: 4 });
cache.registerRebuilder(namespace, reconcile, 26);

async function init() {
  required = true;
  await reconcile();
  if (timer) clearInterval(timer);
  timer = setInterval(() => void reconcile().catch(() => {}), 5000);
  timer.unref();
}

async function stop() {
  nginxDelivery.stopBootstrap();
  clearInterval(timer);
  timer = null;
  await checking?.catch(() => {});
}

function status() {
  return {
    verified: verified < 0 ? null : verified,
    checkedAt,
    lastError: lastError || (degraded ? "redis_unavailable" : ""),
    required,
    ready: verified >= 0
  };
}

function effects(path) {
  const result = [];
  if (/webhook|\/hooks(?:\/|$)/i.test(path)) result.push("webhook");
  if (/callback|ipn|payment|deposits/i.test(path)) result.push("callback");
  if (/^\/api(?:\/|$)/i.test(path)) result.push("api");
  if (/\.[a-z0-9]{1,12}$/i.test(path)) result.push("asset");
  return result;
}

async function preview(input) {
  const sample = extract(input.path, input.host, true);
  const method = input.method ?? "GET";
  if (method === "*" || !matcher.methods.includes(method)) invalid();
  const row = await head();
  const candidate = input.rule ? ruleInput(input.rule, input.rule.id || "preview") : null;
  const candidateProtected = matcher.protectedRoute(candidate?.path || sample.path);
  const rules =
    candidate && !candidateProtected ? [...row.rules.filter(rule => rule.id !== candidate.id), candidate] : row.rules;
  const selections = rules
    .filter(
      rule =>
        rule.enabled &&
        rule.host === sample.host &&
        rule.path === sample.path &&
        (rule.method === "*" || rule.method === method)
    )
    .flatMap(rule => rule.layers);
  return {
    ...sample,
    method,
    revision: row._id,
    protected: candidateProtected,
    effects: effects(candidate?.path || sample.path),
    matches: [...new Set(selections)],
    localBlocks: matcher.matches(sample.host, method, sample.path),
    providers: observedProviders(
      sample.host,
      row._id,
      await Delivery.find({ site: sample.host }).sort({ target: 1 }).lean()
    )
  };
}

async function dashboard() {
  const hosts = managedHosts();
  const [row, nodes, history, deliveries] = await Promise.all([
    head(),
    require("../models/ManagementNode")
      .find({ role: { $in: ["combined", "web"] }, lastSeenAt: { $gt: new Date(Date.now() - 86400000) } })
      .select("host lastSeenAt draining urlBlocklist")
      .sort({ lastSeenAt: -1 })
      .limit(100)
      .lean(),
    Snapshot.find().sort({ _id: -1 }).limit(30).select("actor action target restoredFrom createdAt").lean(),
    Delivery.find({ site: { $in: hosts } })
      .sort({ target: 1 })
      .lean()
  ]);
  const edgeHosts = [...new Set([...hosts, ...deliveries.map(item => item.site)])].sort();
  return {
    revision: row._id,
    edgeHosts,
    items: row.rules,
    hosts,
    nodes,
    local: status(),
    history,
    providers: Object.fromEntries(edgeHosts.map(host => [host, observedProviders(host, row._id, deliveries)]))
  };
}

async function publish(req, action, id) {
  const base = req.body?.revision;
  if (!Number.isSafeInteger(base) || base < 0) invalid();
  const result = await lock.run(
    "security.url_blocklist",
    async guard => {
      const current = await head();
      if (current._id !== base) throw new AppError(409, "errors.conflict");
      let rules = current.rules.slice();
      const index = rules.findIndex(rule => rule.id === id);
      if (["edit", "remove"].includes(action) && index === -1) throw new AppError(404, "errors.not_found");
      let target = id;
      let restoredFrom;
      if (action === "create") {
        target = crypto.randomUUID();
        rules.push(ruleInput(req.body.rule || {}, target));
      }
      if (action === "edit") rules[index] = ruleInput(req.body.rule || {}, id);
      if (action === "remove") rules.splice(index, 1);
      if (action === "restore") {
        restoredFrom = req.body.restore;
        if (!Number.isSafeInteger(restoredFrom) || restoredFrom < 0 || restoredFrom >= base) invalid();
        const previous = restoredFrom === 0 ? { rules: initialRules() } : await Snapshot.findById(restoredFrom).lean();
        if (!previous) throw new AppError(404, "errors.not_found");
        rules = previous.rules;
      }
      validate(rules);
      const changed = ["create", "edit"].includes(action) && rules.find(rule => rule.id === target);
      if (changed?.enabled && !changed.layers.includes("system") && req.body.confirmedEdgeOnly !== true)
        throw new AppError(409, "url_blocklist.confirm_edge_only");
      const revision = base + 1;
      const cacheKey = crypto.randomUUID();
      const details = {
        action: "security.url_blocklist_" + action,
        resource: "url-blocklist",
        target,
        before: action === "restore" ? current.rules : current.rules[index],
        after: action === "restore" ? rules : rules.find(rule => rule.id === target),
        metadata: { revision }
      };
      return audit.operation(req, details, async () => {
        guard.assert();
        try {
          // An insert at base + 1 is the compare-and-swap. The unique primary key
          // prevents even an expired lease holder from overwriting a newer snapshot.
          await Snapshot.create({ _id: revision, cacheKey, rules, actor: req.user._id, action, target, restoredFrom });
        } catch (error) {
          if (error.code === 11000) throw new AppError(409, "errors.conflict");
          throw error;
        }
        adopt({ _id: revision, rules });
        cache.clear(namespace);
        cache.set(namespace, snapshotKey(revision, cacheKey), { _id: revision, rules });
        return { revision, local: status() };
      });
    },
    { key: "security:url-blocklist", busyMessage: "errors.conflict" }
  );
  require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", { revision: result.revision });
  return result;
}

async function retry(req) {
  return audit.operation(req, { action: "security.url_blocklist_retry", resource: "url-blocklist" }, async () => {
    return require("./systemTasks").run(
      {
        kind: "security.url_blocklist.sync",
        title: "URL Blocklist sync",
        actor: req.user._id,
        metadata: { layer: "system" }
      },
      async task => {
        await cache.rebuild(namespace);
        task.assertLease();
        return { ...status(), taskId: task.id };
      }
    );
  });
}

async function edgePreview(input) {
  const host = input?.host;
  if (
    !host ||
    matcher.hostname(host) !== host ||
    (!managedHosts().includes(host) && !(await Delivery.exists({ site: host })))
  )
    throw new AppError(400, "url_blocklist.host_invalid");
  const { _id, rules } = await head();
  const active = layer =>
    rules.filter(
      rule => (rule.enabled || input.drafts === "1") && rule.host === input.host && rule.layers.includes(layer)
    );
  return {
    revision: _id,
    nginx: {
      ...edge.managedNginx(input.host, active("nginx"), _id),
      bootstrapHttp: edge.managedNginx(input.host, [], 0).http
    },
    cloudflare: edge.expressions(input.host, active("cloudflare"))
  };
}

async function inspectEdge(host) {
  if (!managedHosts().includes(host)) throw new AppError(400, "url_blocklist.host_invalid");
  return edge.inspect(host);
}

function publicDelivery(row, revision) {
  if (!row) return null;
  return {
    host: row.site,
    target: row.target,
    desired: revision,
    verified: row.verified,
    checkedAt: row.checkedAt,
    retryAt: row.retryAt,
    taskId: row.taskId,
    state: row.state === "configured" && row.verified !== revision ? "pending" : row.state,
    error: row.error || "",
    pending: Boolean(row.pending),
    previousActive: row.verified !== revision && Boolean(row.observed?.hasRules || row.observed?.rules?.length)
  };
}

function observedProviders(host, revision, deliveries) {
  const status = edge.status(host);
  const matching = deliveries.filter(row => row.site === host);
  const cloud = matching.find(row => row.layer === "cloudflare");
  if (cloud) status.cloudflare = { ...status.cloudflare, ...publicDelivery(cloud, revision), zone: cloud.target };
  status.nginx.nodes = matching.filter(row => row.layer === "nginx").map(row => publicDelivery(row, revision));
  return status;
}

async function nginxTargets(req) {
  const items = await require("./nginxManager").hosts(req.user);
  return items
    .filter(item => item.configured !== false)
    .map(item => ({ id: item.id, name: item.name || item.label || item.id }));
}

async function syncDelivery(req, apply) {
  const { site, layer, target, revision, confirmed } = req.body || {};
  if (!site || matcher.hostname(site) !== site) throw new AppError(400, "url_blocklist.host_invalid");
  if (
    !["nginx", "cloudflare"].includes(layer) ||
    (layer === "nginx" && target !== "primary" && (typeof target !== "string" || !/^[a-f0-9]{24}$/i.test(target))) ||
    !Number.isSafeInteger(revision) ||
    (apply && confirmed !== true)
  )
    invalid();
  return lock.run(
    "security.url_blocklist_delivery",
    async guard => {
      const snapshot = await head();
      if (snapshot._id !== revision) throw new AppError(409, "errors.conflict");
      const details = {
        action: apply ? "security.url_blocklist_edge_apply" : "security.url_blocklist_edge_check",
        resource: "url-blocklist",
        target: site,
        metadata: { revision, layer }
      };
      const perform = async task => {
        guard.assert();
        const result =
          layer === "nginx"
            ? await nginxDelivery.sync(req, site, target, snapshot, apply, guard)
            : await cloudflareDelivery.observe(site, snapshot, apply, task);
        if (apply && (!result || ["failed", "drift", "unknown", "rolled_back"].includes(result.state))) {
          const error = result?.error || "edge_outcome_unknown";
          throw new AppError(error === "zone_rate_limited" ? 429 : 409, "url_blocklist." + error);
        }
        return publicDelivery(result, revision);
      };
      try {
        if (!apply) return await perform();
        return await audit.operation(req, details, () =>
          layer === "cloudflare"
            ? require("./systemTasks").run(
                {
                  kind: "security.url_blocklist.sync",
                  title: "URL Blocklist Cloudflare",
                  actor: req.user._id,
                  metadata: { layer, revision }
                },
                perform
              )
            : perform()
        );
      } finally {
        require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", { revision });
      }
    },
    { key: "security:url-blocklist", busyMessage: "errors.conflict" }
  );
}

module.exports = {
  dashboard,
  edgePreview,
  init,
  inspectEdge,
  nginxTargets,
  preview,
  publish,
  reconcile,
  retry,
  startNginxBootstrap: nginxDelivery.bootstrap,
  status,
  stop,
  syncDelivery
};
