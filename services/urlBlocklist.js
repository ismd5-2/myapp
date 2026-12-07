const crypto = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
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
const automation = require("./urlBlocklistAutomation");
const jobs = require("./jobQueue");
const permissions = require("./adminPermissions");
const nginxManager = require("./nginxManager");
const User = require("../models/User");
const CoreJob = require("../models/CoreJob");
const ManagementNode = require("../models/ManagementNode");
const cfConnection = require("./cloudflareDefense");

const signals = new Map();
let automatedHosts = new Map();
let automationRun;
let transitionCursor = 0;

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
    const row = await Snapshot.findOne({ _id, cacheKey }).select("rules holds automation").lean().maxTimeMS(1500);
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
  matcher.install(matcher.compile(automation.effectiveRules(row.rules, row.holds)));
  automatedHosts = new Map(
    (row.automation || []).filter(item => item.sensitiveEnabled && !item.paused).map(item => [item.host, item])
  );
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
  jobs.register(automation.kind, runDelivery);
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void reconcile().catch(() => {});
    void tickAutomation();
  }, 5000);
  timer.unref();
}

async function stop() {
  nginxDelivery.stopBootstrap();
  clearInterval(timer);
  timer = null;
  await checking?.catch(() => {});
  await automationRun?.catch(() => {});
  signals.clear();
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
  const queued = (row.intents || []).map(automation.jobKey);
  const tasks = queued.length
    ? await CoreJob.find({ dedupeKey: { $in: queued } })
        .select("dedupeKey status lastError runAt")
        .lean()
    : [];
  const edgeHosts = [...new Set([...hosts, ...deliveries.map(item => item.site)])].sort();
  return {
    revision: row._id,
    edgeHosts,
    items: row.rules,
    automation: (row.automation || []).map(({ actor, ...item }) => item),
    exclusions: (row.exclusions || []).map(key => {
      const [host, path, method] = key.split(":");
      return { host, path, method };
    }),
    holds: (row.holds || []).map(({ host, path, method }) => ({ host, path, method })),
    hosts,
    nodes,
    local: status(),
    history,
    providers: Object.fromEntries(
      edgeHosts.map(host => [host, observedProviders(host, row._id, deliveries, row.intents, tasks)])
    )
  };
}

async function snapshotCommit(req, current, next, details, guard, forceHost) {
  const actor = req.user._id;
  const revision = current._id + 1;
  const row = { _id: revision, cacheKey: crypto.randomUUID(), ...next, actor };
  const planned = automation.planIntents({ current, next: row, actor, forceHost });
  const changed = new Map(planned.changed.map(target => [automation.targetKey(target), target]));
  for (const target of automation.bindings(row.automation || [])) {
    const { host, layer } = target;
    if (
      !automation.same(automation.layerRules(current.rules, host, layer), automation.layerRules(row.rules, host, layer))
    )
      changed.set(automation.targetKey(target), target);
  }
  for (const target of changed.values()) await authorizeTarget(req.user, target);
  row.intents = planned.intents;
  return audit.operation(req, details, async () => {
    guard.assert();
    try {
      await Snapshot.create(row);
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "errors.conflict");
      throw error;
    }
    adopt(row);
    cache.clear(namespace);
    cache.set(namespace, snapshotKey(revision, row.cacheKey), row);
    return { revision, local: status() };
  });
}

function notify(revision) {
  require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", { revision });
}

async function withPublishLock(work) {
  for (const wait of [75, 150, 300, 600, 1000, 0]) {
    try {
      return await lock.run("security.url_blocklist", work, {
        key: automation.lockKey,
        busyMessage: "errors.conflict"
      });
    } catch (error) {
      if (error.code !== "operation_lock_busy" || !wait) throw error;
      await delay(wait);
    }
  }
}

async function publish(req, action, id) {
  const base = req.body?.revision;
  if (!Number.isSafeInteger(base) || base < 0) invalid();
  const result = await withPublishLock(async guard => {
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
    if (action === "edit") {
      const { source, reason } = current.rules[index];
      rules[index] = { ...ruleInput(req.body.rule || {}, id), source, reason };
    }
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
    const setting = changed && current.automation?.find(item => item.host === changed.host);
    if (
      changed?.enabled &&
      setting &&
      ((changed.layers.includes("nginx") && !setting.nginx.length) ||
        (changed.layers.includes("cloudflare") && !setting.zone))
    )
      throw new AppError(409, "url_blocklist.configure_edge_first");
    if (changed?.enabled && !changed.layers.includes("system") && req.body.confirmedEdgeOnly !== true)
      throw new AppError(409, "url_blocklist.confirm_edge_only");
    const revision = base + 1;
    const details = {
      action: "security.url_blocklist_" + action,
      resource: "url-blocklist",
      target,
      before: action === "restore" ? current.rules : current.rules[index],
      after: action === "restore" ? rules : rules.find(rule => rule.id === target),
      metadata: { revision }
    };
    const exclusions = new Set(current.exclusions || []);
    const old = current.rules[index];
    if (
      old?.source === "automatic" &&
      (action === "remove" ||
        (action === "edit" && (!changed.enabled || automation.signature(changed) !== automation.signature(old))))
    )
      exclusions.add(automation.signature(old));
    if (exclusions.size > 1000) throw new AppError(409, "url_blocklist.exclusions_limit");
    const holds = automation.transitionHolds(current.rules, rules, current.holds, req.user._id);
    return snapshotCommit(
      req,
      current,
      { rules, action, target, restoredFrom, holds, automation: current.automation, exclusions: [...exclusions] },
      details,
      guard
    );
  });
  notify(result.revision);
  void tickAutomation();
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
        const snapshot = await head();
        const active = (snapshot.intents || []).filter(
          intent => !snapshot.automation?.find(setting => setting.host === intent.host)?.paused
        );
        await enqueueDeliveries(snapshot);
        const byKey = new Map(active.map(intent => [automation.jobKey(intent), intent]));
        const failed = await CoreJob.find({
          dedupeKey: { $in: [...byKey.keys()] },
          status: { $in: ["failed", "cancelled"] },
          archivedAt: null
        })
          .select("dedupeKey")
          .lean();
        for (const row of failed) {
          task.assertLease();
          await authorizeTarget(req.user, byKey.get(row.dedupeKey));
          await jobs.retry(String(row._id)).catch(error => {
            if (error.statusCode !== 409) throw error;
          });
        }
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
  const { _id, rules, holds } = await head();
  const effective = input.drafts === "1" ? rules : automation.effectiveRules(rules, holds);
  const active = layer =>
    effective.filter(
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

function observedProviders(host, revision, deliveries, intents = [], tasks = []) {
  const status = edge.status(host);
  const matching = deliveries.filter(row => row.site === host);
  const desired = intents.filter(intent => intent.host === host);
  const revisionFor = row =>
    desired.find(item => item.layer === row.layer && item.target === row.target)?.revision ?? revision;
  const cloud = matching.find(row => row.layer === "cloudflare");
  const cloudIntent = desired.find(item => item.layer === "cloudflare");
  if (cloud)
    status.cloudflare = { ...status.cloudflare, ...publicDelivery(cloud, revisionFor(cloud)), zone: cloud.target };
  else if (cloudIntent)
    status.cloudflare = { ...status.cloudflare, state: "pending", error: "", desired: cloudIntent.revision };
  status.nginx.nodes = matching.filter(row => row.layer === "nginx").map(row => publicDelivery(row, revisionFor(row)));
  for (const intent of desired.filter(item => item.layer === "nginx")) {
    if (!status.nginx.nodes.some(row => row.target === intent.target))
      status.nginx.nodes.push({ state: "pending", target: intent.target, desired: intent.revision });
  }
  for (const intent of desired) {
    const job = tasks.find(item => item.dedupeKey === automation.jobKey(intent));
    const item =
      intent.layer === "cloudflare"
        ? status.cloudflare
        : status.nginx.nodes.find(node => node.target === intent.target);
    if (!job || !item || item.verified === intent.revision) continue;
    if (["failed", "cancelled"].includes(job.status) && item.state === "pending") item.state = "failed";
    if (job.status === "retry" && !item.retryAt) item.retryAt = job.runAt;
    if (!item.error && typeof job.lastError === "string" && job.lastError.startsWith("url_blocklist."))
      item.error = job.lastError.slice("url_blocklist.".length);
  }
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
      const saved = await head();
      const intent = saved.intents?.find(
        item => item.host === site && item.layer === layer && (layer === "cloudflare" || item.target === target)
      );
      const snapshot = {
        ...saved,
        _id: intent?.revision ?? saved._id,
        rules: automation.effectiveRules(saved.rules, saved.holds)
      };
      if (saved._id !== revision) throw new AppError(409, "errors.conflict");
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
            : await cloudflareDelivery.observe(site, snapshot, apply, task, intent?.target);
        if (apply && (!result || ["failed", "drift", "unknown", "rolled_back"].includes(result.state))) {
          const error = result?.error || "edge_outcome_unknown";
          throw new AppError(error === "zone_rate_limited" ? 429 : 409, "url_blocklist." + error);
        }
        return publicDelivery(result, snapshot._id);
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

function ensureWriter(user) {
  if (!permissions.can(user, "security.write")) throw new AppError(403, "errors.forbidden");
}

async function authorizeTarget(user, target) {
  ensureWriter(user);
  if (target.layer !== "nginx") return;
  nginxManager.allowed(user, "nginx.config.read");
  nginxManager.allowed(user, "nginx.config.write");
  await nginxManager.target(user, target.target);
}

async function activeActor(id) {
  const user = await User.findById(id).select("_id role status active archivedAt permissions").lean();
  if (!user || user.status === "disabled" || user.status === "banned" || user.active === false || user.archivedAt)
    throw new AppError(403, "errors.forbidden");
  ensureWriter(user);
  return user;
}

function saveOptions(input) {
  const { host, nginx, cloudflare, catalog = [], sensitiveEnabled, paused } = input;
  const layers = input.layers || [];
  if (
    !managedHosts().includes(host) ||
    !Array.isArray(nginx) ||
    nginx.length > 8 ||
    new Set(nginx).size !== nginx.length ||
    nginx.some(target => typeof target !== "string" || !(target === "primary" || /^[a-f0-9]{24}$/.test(target))) ||
    [cloudflare, sensitiveEnabled, paused].some(value => typeof value !== "boolean") ||
    !Array.isArray(layers) ||
    layers.some(layer => !matcher.layers.includes(layer))
  )
    invalid();
  if (!Array.isArray(catalog) || catalog.length > 50 || catalog.some(path => !automation.safeAutomaticPath(path)))
    throw new AppError(400, "url_blocklist.invalid_sensitive_catalog");
  if (sensitiveEnabled && !layers.length) throw new AppError(400, "url_blocklist.sensitive_layers_required");
  if (sensitiveEnabled && layers.includes("nginx") && !nginx.length)
    throw new AppError(400, "url_blocklist.sensitive_nginx_required");
  if (sensitiveEnabled && layers.includes("cloudflare") && !cloudflare)
    throw new AppError(400, "url_blocklist.sensitive_cloudflare_required");
  return {
    host,
    nginx: [...nginx].sort(),
    cloudflare,
    catalog: [...new Set(catalog)].sort(),
    layers: matcher.layers.filter(layer => layers.includes(layer)),
    sensitiveEnabled,
    paused
  };
}

async function configureAutomation(req) {
  ensureWriter(req.user);
  const options = saveOptions(req.body || {});
  const { host, nginx, cloudflare, paused } = options;
  if (options.sensitiveEnabled && !options.layers.includes("system") && req.body.confirmedEdgeOnly !== true)
    throw new AppError(409, "url_blocklist.confirm_edge_only");
  const result = await withPublishLock(async guard => {
    const current = await head();
    if (current._id !== req.body.revision) throw new AppError(409, "errors.conflict");
    const previous = current.automation?.find(item => item.host === host);
    let zone = "";
    if (cloudflare) {
      const capability = paused && previous?.zone ? { zone: previous.zone, proxied: true } : await edge.inspect(host);
      if (!capability.proxied || capability.quota === null || capability.skipRules)
        throw new AppError(
          409,
          "url_blocklist." + (capability.skipRules ? "zone_skip_active" : capability.error || "zone_quota_unknown")
        );
      zone = capability.zone;
    }
    for (const target of nginx) {
      await authorizeTarget(req.user, { layer: "nginx", target });
      if (!paused || !previous?.nginx.includes(target)) await nginxDelivery.inspectTarget(req, target, host);
    }
    const applied = await Delivery.find({ site: host }).lean();
    if (
      applied.some(
        row =>
          (row.pending || row.observed?.hasRules || row.observed?.rules?.length) &&
          (row.layer === "nginx"
            ? !nginx.includes(row.target) && (nginx.length > 0 || previous?.nginx.includes(row.target))
            : zone !== row.target && (zone || previous?.zone))
      )
    )
      throw new AppError(409, "url_blocklist.remove_rules_before_detach");
    const settings = { ...options, zone, actor: String(req.user._id), generation: current._id + 1 };
    delete settings.cloudflare;
    const nextAutomation = [...(current.automation || []).filter(item => item.host !== host), settings];
    const exclusions = (current.exclusions || []).filter(key => {
      if (typeof req.body.clearExclusion !== "string") return true;
      return key !== automation.signature({ host, path: req.body.clearExclusion, method: "*" });
    });
    const action = "security.url_blocklist_automation";
    return snapshotCommit(
      req,
      current,
      {
        action,
        target: host,
        rules: current.rules,
        holds: current.holds,
        automation: nextAutomation,
        exclusions
      },
      { action, resource: "url-blocklist", target: host, before: previous, after: settings },
      guard,
      host
    );
  });
  notify(result.revision);
  void tickAutomation();
  return result;
}

function observeSensitive(authority, url, reason) {
  if (!automatedHosts.size || typeof url !== "string" || !url.startsWith("/")) return;
  const host = matcher.hostname(authority);
  const settings = automatedHosts.get(host);
  if (!settings) return;
  const path = matcher.requestPath(url);
  if (!automation.detectedPathAllowed(path, reason, settings)) return;
  const rule = { host, path, method: "*" };
  const key = automation.signature(rule);
  if (!signals.has(key) && signals.size < 100) signals.set(key, { ...rule, reason, generation: settings.generation });
}

async function addSensitive(signal) {
  return lock.run(
    "security.url_blocklist",
    async guard => {
      const current = await head();
      const settings = current.automation?.find(item => item.host === signal.host);
      if (
        settings?.generation !== signal.generation ||
        !automation.candidateAllowed(signal, settings, current.exclusions || [], current.rules)
      )
        return;
      const user = await activeActor(settings.actor);
      if (current.rules.length >= maxRules) return;
      const target = crypto.randomUUID();
      if (!managedHosts().includes(signal.host)) return;
      const { host, path, method, reason } = signal;
      const rule = {
        ...ruleInput({ host, path, method, layers: settings.layers, enabled: true }, target),
        source: "automatic",
        reason
      };
      const rules = [...current.rules, rule];
      validate(rules);
      const action = "security.url_blocklist_auto_add";
      const result = await snapshotCommit(
        { user },
        current,
        {
          rules,
          action,
          target,
          automation: current.automation,
          holds: current.holds,
          exclusions: current.exclusions
        },
        { action, resource: "url-blocklist", target, after: rule },
        guard
      );
      notify(result.revision);
    },
    { key: automation.lockKey, busyMessage: "errors.conflict" }
  );
}

async function enqueueDeliveries(snapshot) {
  const active = (snapshot.intents || []).filter(intent => {
    const settings = snapshot.automation?.find(item => item.host === intent.host);
    return settings && !settings.paused;
  });
  if (!active.length) return;
  const keys = active.map(automation.jobKey);
  const existing = await CoreJob.find({ dedupeKey: { $in: keys } })
    .select("dedupeKey")
    .lean();
  const present = new Set(existing.map(item => item.dedupeKey));
  for (const intent of active) {
    const dedupeKey = automation.jobKey(intent);
    if (!present.has(dedupeKey))
      await jobs.enqueue(automation.kind, intent, { dedupeKey, createdBy: intent.actor, maxAttempts: 10 });
  }
}

function tickAutomation() {
  if (automationRun) return automationRun;
  automationRun = (async () => {
    for (const [key, signal] of [...signals].slice(0, 10)) {
      try {
        await addSensitive(signal);
        signals.delete(key);
      } catch (error) {
        if (error.code === "operation_lock_busy") break;
        signals.delete(key);
        logger.warn("security.url_blocklist_auto_add_failed", { code: error.i18nKey || error.code });
      }
    }
    const snapshot = await head();
    await enqueueDeliveries(snapshot);
    if (snapshot.holds?.length) await settleTransitions(snapshot);
  })()
    .catch(error => {
      if (error.code !== "operation_lock_busy")
        logger.warn("security.url_blocklist_automation_failed", { code: error.i18nKey || error.code });
    })
    .finally(() => {
      automationRun = null;
    });
  return automationRun;
}

async function runDelivery(intent, job) {
  return lock.run(
    "security.url_blocklist_delivery",
    async guard => {
      const current = await head();
      const hash = automation.jobKey(intent);
      const desired = current.intents?.find(item => automation.jobKey(item) === hash);
      if (!desired) return { status: "superseded" };
      const settings = current.automation?.find(item => item.host === intent.host);
      if (!settings || settings.paused) throw new AppError(409, "url_blocklist.automation_paused");
      const user = await activeActor(desired.actor);
      await authorizeTarget(user, desired);
      const { layer, host, target, revision } = desired;
      const snapshot = { _id: revision, rules: automation.effectiveRules(current.rules, current.holds) };
      const deliveryGuard = {
        assert() {
          guard.assert();
          job.assertLease();
        }
      };
      deliveryGuard.assert();
      const getResult = async task => {
        task?.assertLease();
        deliveryGuard.assert();
        return layer === "nginx"
          ? nginxDelivery.sync({ user }, host, target, snapshot, true, deliveryGuard)
          : cloudflareDelivery.observe(
              host,
              snapshot,
              true,
              {
                id: task.id,
                assertLease() {
                  task.assertLease();
                  deliveryGuard.assert();
                }
              },
              target
            );
      };
      try {
        const result =
          layer === "nginx"
            ? await getResult()
            : await require("./systemTasks").run(
                {
                  kind: "security.url_blocklist.sync",
                  title: "URL Blocklist Cloudflare",
                  actor: user._id,
                  metadata: { layer, host, revision }
                },
                async task => deliveryResult(await getResult(task), revision)
              );
        return deliveryResult(result, revision);
      } finally {
        notify(current._id);
      }
    },
    { key: automation.lockKey, busyMessage: "errors.conflict" }
  );
}

function deliveryResult(row, revision) {
  if (row?.state === "configured" && row.verified === revision)
    return { state: row.state, verified: row.verified, taskId: row.taskId || null };
  const error = new AppError(409, "url_blocklist." + (row?.error || "edge_delivery_pending"));
  error.retryDelayMs = row?.retryAt ? Math.max(0, new Date(row.retryAt).getTime() - Date.now()) : 0;
  throw error;
}

async function settledRule(snapshot, rule, hold, state) {
  const replacement = hold.replacement || rule.layers.filter(layer => !hold.layers.includes(layer));
  if (!replacement.length) return false;
  if (replacement.includes("system") && !state.system) return false;
  const targets = snapshot.intents?.filter(item => item.host === rule.host) || [];
  const nginx = targets.filter(item => item.layer === "nginx" && state.settings.nginx.includes(item.target));
  if (
    replacement.includes("nginx") &&
    (!nginx.length || nginx.length !== state.settings.nginx.length || !nginx.every(item => state.verified(item)))
  )
    return false;
  const cf = targets.find(item => item.layer === "cloudflare" && item.target === state.settings.zone);
  if (
    replacement.includes("cloudflare") &&
    (!cf ||
      !state.verified(cf) ||
      !(await cloudflareDelivery.hasEvidence(cf, rule, cf.createdAt || snapshot.createdAt)))
  )
    return false;
  return true;
}

async function settleTransitions(snapshot) {
  const nodes = await ManagementNode.find({
    role: { $in: ["combined", "web"] },
    draining: { $ne: true },
    lastSeenAt: { $gt: new Date(Date.now() - 30000) }
  })
    .select("urlBlocklist")
    .lean();
  const system = verified === snapshot._id && nodes.every(node => node.urlBlocklist?.verified === snapshot._id);
  const rows = await Delivery.find({ site: { $in: [...new Set(snapshot.holds.map(item => item.host))] } }).lean();
  const verifiedTarget = intent =>
    rows.some(
      row =>
        row.site === intent.host &&
        row.layer === intent.layer &&
        row.target === intent.target &&
        row.verified === intent.revision &&
        row.state === "configured" &&
        !row.pending
    );
  const resolved = new Map();
  const ordered = [...snapshot.holds.slice(transitionCursor), ...snapshot.holds.slice(0, transitionCursor)];
  transitionCursor = (transitionCursor + 8) % snapshot.holds.length;
  for (const hold of ordered.slice(0, 8)) {
    const settings = snapshot.automation?.find(item => item.host === hold.host);
    if (!settings || settings.paused || resolved.has(hold.host)) continue;
    const rule = snapshot.rules.find(item => item.enabled && automation.signature(item) === automation.signature(hold));
    if (rule && (await settledRule(snapshot, rule, hold, { system, settings, verified: verifiedTarget })))
      resolved.set(hold.host, { hold, settings });
  }
  if (!resolved.size) return;
  await lock.run(
    "security.url_blocklist",
    async guard => {
      const current = await head();
      if (current._id !== snapshot._id) return;
      const [{ settings, hold }] = resolved.values();
      const actor = hold.actor || settings.actor;
      const user = await activeActor(actor);
      const action = "security.url_blocklist_transition_verified";
      const target = hold.host;
      const result = await snapshotCommit(
        { user },
        current,
        {
          action,
          target,
          rules: current.rules,
          automation: current.automation,
          exclusions: current.exclusions,
          holds: current.holds.filter(item => automation.signature(item) !== automation.signature(hold))
        },
        { action, resource: "url-blocklist", target, before: hold },
        guard
      );
      notify(result.revision);
    },
    { key: automation.lockKey, busyMessage: "errors.conflict" }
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
  syncDelivery,
  configureAutomation,
  observeSensitive
};
