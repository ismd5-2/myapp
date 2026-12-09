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
const regex = require("./urlBlocklistRegex");
const revisions = require("./urlBlocklistRevision");
const signals = require("./urlBlocklistSignals");
const listing = require("./urlBlocklistListing");
const transfer = require("./urlBlocklistTransfer");
const statistics = require("./urlBlocklistStats");
const edgeStatistics = require("./urlBlocklistEdgeStats");
const capacity = require("./urlBlocklistCapacity");
const history = require("./urlBlocklistHistory");
const expiry = require("./urlBlocklistExpiry");
const healthIncidents = require("./urlBlocklistHealthIncidents");
const fleet = require("./urlBlocklistFleet");
const flags = require("./featureFlags");
const edge = require("./urlBlocklistEdge");
const cloudflareDelivery = require("./urlBlocklistCloudflare");
const nginxDelivery = require("./urlBlocklistNginx");
const automation = require("./urlBlocklistAutomation");
const jobs = require("./jobQueue");
const systemTasks = require("./systemTasks");
const permissions = require("./adminPermissions");
const nginxManager = require("./nginxManager");
const User = require("../models/User");
const CoreJob = require("../models/CoreJob");
const ManagementNode = require("../models/ManagementNode");
const cfConnection = require("./cloudflareDefense");

let automatedHosts = new Map();
let hasAutomationWork = false;
let hasAutomationSettings = false;
let automationRun;
let edgeReviewRun;
let nextEdgeReview = 0;
let retentionReview;
let nextRetentionReview = 0;
const edgeReviewInterval = 15 * 60000;
let transitionCursor = 0;

const namespace = "security-url-blocklist";
const snapshotNamespace = "security-url-blocklist-snapshots";
const sampleId = "xmlrpc-example";
const empty = { _id: 0, rules: [] };
let required = false;
let verified = -1;
let verifiedDigest = null;
let lastDatabaseCheck = 0;
let nextDatabaseCheck = 0;
let revisionPoll;
let checkedAt = null;
let lastError = "";
let degraded = false;
let checking;
let timer;
let stopped = true;
let nextOfflineAutomation = 0;
let nextExpiryAt = Infinity;
let healthSample;
let healthPending;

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

async function head() {
  return (await Snapshot.findOne().sort({ _id: -1 }).lean().maxTimeMS(1500)) || { ...empty, rules: initialRules() };
}

function snapshotKey(revision, cacheKey) {
  return revision + ":" + cacheKey;
}

async function readSnapshot({ _id, cacheKey }) {
  if (_id === 0) return empty;
  return cache.remember(snapshotNamespace, snapshotKey(_id, cacheKey), async () => {
    const row = await Snapshot.findOne({ _id, cacheKey })
      .select("rules holds automation intents cacheKey whitelist capacity")
      .lean()
      .maxTimeMS(1500);
    if (!row) throw new Error("url_blocklist_snapshot_missing");
    return row;
  });
}

function adopt(row, digest = revisions.digest(row)) {
  if (row._id <= verified) return;
  if (
    !Array.isArray(row.rules) ||
    row.rules.some(
      rule =>
        !matcher.validRulePath(rule.path, rule.matchType) ||
        matcher.protectedRule(rule, false) ||
        matcher.hostname(rule.host) !== rule.host ||
        !rule.host ||
        !matcher.methods.includes(rule.method) ||
        !Array.isArray(rule.layers)
    )
  )
    throw new Error("url_blocklist_snapshot_invalid");
  matcher.install(matcher.compile(automation.effectiveRules(row.rules, row.holds), row.whitelist));
  automatedHosts = new Map(
    (row.automation || []).filter(item => item.sensitiveEnabled && !item.paused).map(item => [item.host, item])
  );
  hasAutomationWork = Boolean(row.intents?.length || row.holds?.length || automatedHosts.size);
  hasAutomationSettings = Boolean(row.automation?.length);
  nextExpiryAt = expiry.next(row.rules);
  verified = row._id;
  verifiedDigest = digest;
  checkedAt = new Date();
}

async function shareRevision(row, digest) {
  try {
    await revisions.publish(row, digest);
    degraded = false;
  } catch (error) {
    degraded = error.code !== "CACHE_REDIS_UNAVAILABLE" || cache.redisStatus().configured;
    if (error.message === "url_blocklist_revision_identity_conflict") throw error;
  }
}

function reconcile() {
  if (checking) return checking;
  checking = (async () => {
    try {
      const row = (await Snapshot.findOne().sort({ _id: -1 }).lean().maxTimeMS(1500)) || empty;
      const digest = revisions.digest(row);
      if (row._id < verified || (row._id === verified && digest !== verifiedDigest))
        throw new Error("url_blocklist_revision_identity_conflict");
      adopt(row, digest);
      if (row._id) cache.set(snapshotNamespace, snapshotKey(row._id, row.cacheKey), row);
      await shareRevision(row, digest);
      lastDatabaseCheck = Date.now();
      nextDatabaseCheck = lastDatabaseCheck + (degraded ? 8000 : 60000 + Math.random() * 10000);
      if (!cache.redisStatus().configured) nextDatabaseCheck = lastDatabaseCheck + 15000;
      checkedAt = new Date();
      lastError = "";
    } catch (error) {
      if (!lastError) logger.warn("security.url_blocklist_sync_failed", { error });
      lastError = "sync_failed";
      nextDatabaseCheck = Date.now() + 15000;
      throw error;
    }
  })().finally(() => {
    checking = null;
  });
  return checking;
}

async function followRedisRevision() {
  if (verified < 0) return reconcile();
  if (!cache.redisStatus().connected) return;
  if (checking) await checking;
  const pointer = await revisions.read();
  if (!pointer) return reconcile();
  // Lower revisions can appear after a Redis restore or after a concurrent publication.
  if (pointer.revision < verified) return reconcile();
  if (pointer.revision === verified && pointer.digest !== verifiedDigest)
    throw new Error("url_blocklist_revision_identity_conflict");
  if (pointer.revision > verified) {
    const row = await readSnapshot({ _id: pointer.revision, cacheKey: pointer.cacheKey });
    if (row._id !== pointer.revision || revisions.digest(row) !== pointer.digest)
      throw new Error("url_blocklist_revision_digest_mismatch");
    adopt(row, pointer.digest);
  }
  checkedAt = new Date();
  degraded = false;
}

function pollRevision() {
  if (revisionPoll) return revisionPoll;
  revisionPoll = (async () => {
    const redis = cache.redisStatus();
    const now = Date.now();
    if (now >= nextDatabaseCheck) return reconcile();
    if (!redis.configured) return;
    if (!redis.connected) {
      degraded = true;
      if (!lastError && now - lastDatabaseCheck >= 8000) await reconcile();
      return;
    }
    try {
      await followRedisRevision();
    } catch (error) {
      if (error.code === "CACHE_REDIS_UNAVAILABLE") {
        degraded = true;
        if (Date.now() - lastDatabaseCheck >= 8000) await reconcile();
        return;
      }
      if (!lastError) logger.warn("security.url_blocklist_sync_failed", { error });
      lastError = "sync_failed";
      await reconcile();
    }
  })().finally(() => {
    revisionPoll = null;
  });
  return revisionPoll;
}

cache.configure(snapshotNamespace, { ttlMs: 3600000, maxEntries: 4 });
cache.registerRebuilder(namespace, reconcile, 26);
cache.registerRebuilder(revisions.namespace, followRedisRevision, 27);

async function init() {
  required = true;
  await reconcile();
  stopped = false;
  jobs.register(automation.kind, runDelivery);
  if (timer) clearInterval(timer);
  timer = setInterval(() => {
    void pollRevision()
      .catch(() => {})
      .then(() => {
        if (!stopped) return healthIncidents.tick(healthSummary);
      })
      .catch(() => {});
    void statistics.flush();
    void tickAutomation();
    void tickEdgeReview();
    void tickRetentionReview();
  }, 5000);
  timer.unref();
}

async function stop() {
  stopped = true;
  nginxDelivery.stopBootstrap();
  clearInterval(timer);
  timer = null;
  await revisionPoll?.catch(() => {});
  await checking?.catch(() => {});
  await automationRun?.catch(() => {});
  await edgeReviewRun?.catch(() => {});
  await retentionReview?.catch(() => {});
  if (cache.redisStatus().connected) await signals.flush().catch(() => {});
  await statistics.flush();
}

function status() {
  return {
    verified: verified < 0 ? null : verified,
    digest: verifiedDigest,
    capability: 7,
    checkedAt,
    lastError: lastError || (degraded ? "redis_unavailable" : ""),
    required,
    ready: verified >= 0
  };
}

function health() {
  const local = status();
  const redis = cache.redisStatus();
  const counter = require("./securityDefense").sensitiveCounterStatus();
  const stale = local.checkedAt && Date.now() - local.checkedAt.getTime() > 90000;
  return {
    status: !local.required
      ? "unknown"
      : !local.ready || local.lastError || stale || counter.source === "local"
        ? "warning"
        : "up",
    verified: local.verified,
    checkedAt: local.checkedAt,
    reason: local.lastError || (stale ? "stale" : ""),
    redis: redis.status,
    counter: counter.source,
    counterDiagnostics: {
      attempts: counter.redisAttempts,
      timeouts: counter.redisTimeouts,
      errors: counter.redisErrors,
      latencyMs: counter.lastRedisMs,
      deadlineMs: counter.deadlineMs,
      localHits: counter.localHits
    },
    buffered: signals.status().localBuffered
  };
}

async function collectHealthEvidence() {
  const [current, nodes, delivery, queue] = await Promise.all([
    head(),
    observedNodes(),
    Delivery.find({ site: { $in: managedHosts() } })
      .select("site layer target verified state checkedAt observed pending")
      .limit(101)
      .lean()
      .maxTimeMS(1500),
    signals.snapshot()
  ]);
  const nginxEvidence = await edgeStatistics.nginxVerifications(delivery);
  const edge = Object.fromEntries(
    ["nginx", "cloudflare"].map(layer => {
      const desired = (current.intents || []).filter(item => item.layer === layer);
      for (const row of delivery) {
        if (row.layer === layer && !desired.some(item => item.host === row.site && item.target === row.target))
          desired.push({ host: row.site, target: row.target, revision: current._id });
      }
      const observations = desired.map(intent =>
        delivery.find(row => row.site === intent.host && row.layer === layer && row.target === intent.target)
      );
      const currentStates = observations.map((row, index) =>
        publicDelivery(row, desired[index].revision, nginxEvidence.get(row?._id))
      );
      return [
        layer,
        {
          targets: desired.length,
          pending: currentStates.filter(row => !row || row.state !== "configured").length,
          drift: currentStates.filter(row => row?.state === "drift").length,
          unconfirmed: currentStates.filter(row => row?.state === "awaiting_verification").length
        }
      ];
    })
  );
  const capacityReport = capacity.report(current.rules, current.capacity);
  return {
    checkedAt: new Date(),
    fleet: fleet.observed(nodes, current._id, revisions.digest(current), status(), reviewCapability(current)),
    edge,
    queue: { state: queue.state, backlog: queue.backlog, deadCount: queue.deadCount },
    capacity: capacityReport.total,
    expiryDue: expiry.next(current.rules) <= Date.now()
  };
}

async function healthSummary() {
  const local = health();
  if (!required) return local;
  if (!healthSample || Date.now() - healthSample.checkedAt.getTime() >= 15000) {
    if (!healthPending) {
      healthPending = collectHealthEvidence()
        .then(evidence => (healthSample = evidence))
        .catch(() => null)
        .finally(() => {
          healthPending = null;
        });
    }
    const updated = await healthPending;
    if (!updated) return { ...local, evidenceUnavailable: true };
  }
  const evidence = healthSample;
  const warning =
    evidence.fleet.state === "pending" ||
    evidence.edge.nginx.drift ||
    evidence.edge.nginx.unconfirmed ||
    evidence.edge.cloudflare.drift ||
    evidence.edge.cloudflare.unconfirmed ||
    evidence.capacity.percent >= 90 ||
    evidence.expiryDue;
  return { ...local, status: warning ? "warning" : local.status, evidence };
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
  const candidateProtected = candidate && matcher.protectedRule(candidate);
  const protectedSample =
    matcher.protectedRoute(sample.path) ||
    (candidate && matcher.v2Only(candidate) && matcher.protectedRule({ path: sample.path, caseSensitive: false }));
  if (candidate) assertLayerCapability(candidate);
  const rules =
    candidate && !candidateProtected ? [...row.rules.filter(rule => rule.id !== candidate.id), candidate] : row.rules;
  const selections = rules
    .filter(
      rule =>
        matcher.edgeCompatible(rule) &&
        rule.enabled &&
        (!rule.expiresAt || new Date(rule.expiresAt).getTime() > Date.now()) &&
        rule.host === sample.host &&
        rule.path === sample.path &&
        (rule.method === "*" || rule.method === method)
    )
    .flatMap(rule => rule.layers.filter(layer => layer !== "system"));
  const match = rules => matcher.findMatch(sample.host, method, sample.path, matcher.compile(rules, row.whitelist));
  const systemRule = match(rules);
  const existing =
    candidate && !candidateProtected && match([candidate])
      ? match(row.rules.filter(rule => rule.id !== candidate.id))
      : null;
  if (systemRule) selections.unshift("system");
  return {
    ...sample,
    method,
    revision: row._id,
    protected: Boolean(protectedSample || candidateProtected),
    effects: effects(candidate?.path || sample.path),
    matches: [...new Set(selections)],
    localBlocks: matcher.matches(sample.host, method, sample.path),
    systemRule: systemRule?.path ?? null,
    sampleOverlap: existing?.path ?? null,
    providers: observedProviders(
      sample.host,
      row._id,
      await Delivery.find({ site: sample.host }).sort({ target: 1 }).lean()
    )
  };
}

async function stats(query) {
  if (query.host && !managedHosts().includes(query.host)) throw new AppError(400, "url_blocklist.host_invalid");
  const period = query.period ?? "7d";
  if (!["7d", "24h"].includes(period)) invalid();
  const now = Date.now();
  const hosts = query.host ? [query.host] : managedHosts();
  const [report, cloudflare, nginx] = await Promise.all([
    statistics.overview(query.host || "", now, period),
    edgeStatistics.cloudflare(hosts, now, period),
    edgeStatistics.nginx(hosts, now, period)
  ]);
  return { ...report, edge: { nginx: nginx.state, cloudflare: cloudflare.state }, edgeSeries: { nginx, cloudflare } };
}

async function revisionDiff(revision) {
  return history.diff(await head(), revision, initialRules());
}

async function retentionPreview() {
  return history.retentionPreview(await head());
}

async function applyRetention(req) {
  ensureWriter(req.user);
  const { revision, revisions, confirmed } = req.body || {};
  if (!Number.isSafeInteger(revision) || confirmed !== true) invalid();
  return withPublishLock(async guard => {
    const current = await head();
    if (current._id !== revision) throw new AppError(409, "errors.conflict");
    const filter = await history.planDeletion(current, revisions);
    await requireV2Fleet(current, reviewCapability(current));
    return audit.operation(
      req,
      {
        action: "security.url_blocklist_history_delete",
        resource: "url-blocklist",
        metadata: { revision, revisions }
      },
      async () => {
        guard.assert();
        const result = await Snapshot.deleteMany(filter).maxTimeMS(1500);
        return { deleted: result.deletedCount };
      }
    );
  });
}

async function pinSnapshot(req, revision) {
  ensureWriter(req.user);
  const { revision: base, pinned } = req.body || {};
  const id = Number(revision);
  if (
    !/^[1-9]\d*$/.test(revision) ||
    !Number.isSafeInteger(id) ||
    !Number.isSafeInteger(base) ||
    typeof pinned !== "boolean"
  )
    invalid();
  return withPublishLock(async guard => {
    const current = await head();
    if (current._id !== base) throw new AppError(409, "errors.conflict");
    const snapshot = await Snapshot.findById(id).select("pinnedAt").lean().maxTimeMS(1500);
    if (!snapshot) throw new AppError(404, "errors.not_found");
    if (Boolean(snapshot.pinnedAt) === pinned) return { pinnedAt: snapshot.pinnedAt || null };
    const pinnedAt = pinned ? new Date() : null;
    return audit.operation(
      req,
      {
        action: "security.url_blocklist_pin_snapshot",
        resource: "url-blocklist",
        target: String(id),
        before: { pinnedAt: snapshot.pinnedAt || null },
        after: { pinnedAt }
      },
      async () => {
        guard.assert();
        const result = await Snapshot.updateOne({ _id: id }, { $set: { pinnedAt } });
        if (!result.matchedCount) throw new AppError(409, "errors.conflict");
        return { pinnedAt };
      }
    );
  });
}

function suggestionGroups(row, host) {
  const groups = new Map();
  for (const rule of row.rules) {
    if (
      !rule.enabled ||
      rule.source === "automatic" ||
      matcher.v2Only(rule) ||
      rule.layers.some(layer => layer !== "system")
    )
      continue;
    if (host && host !== rule.host) continue;
    const path = rule.path.slice(0, rule.path.lastIndexOf("/"));
    if (!path || matcher.protectedRule({ path, matchType: "prefix" })) continue;
    const key = [rule.host, rule.method, path].join(":");
    if (!groups.has(key))
      groups.set(key, { host: rule.host, method: rule.method, path, layers: ["system"], items: [] });
    groups.get(key).items.push({ id: rule.id, path: rule.path });
  }
  return [...groups.entries()]
    .filter(([, item]) => item.items.length >= 3)
    .slice(0, 25)
    .map(([key, item]) => ({
      ...item,
      id: crypto.createHash("sha256").update(key).digest("hex"),
      estimatedSlotsSaved: item.items.length - 1,
      expandsScope: true
    }));
}

async function suggestions(query) {
  if (query.host && !managedHosts().includes(query.host)) throw new AppError(400, "url_blocklist.host_invalid");
  const row = await head();
  return { revision: row._id, items: suggestionGroups(row, query.host) };
}

function prepareSuggestion(current, body) {
  if (!Number.isSafeInteger(body.revision) || !/^[a-f0-9]{64}$/.test(body.id)) invalid();
  if (current._id !== body.revision) throw new AppError(409, "errors.conflict");
  if (body.host && !managedHosts().includes(body.host)) throw new AppError(400, "url_blocklist.host_invalid");
  const group = suggestionGroups(current, body.host).find(item => item.id === body.id);
  if (!group) throw new AppError(404, "errors.not_found");
  const ids = new Set(group.items.map(item => item.id));
  const sources = current.rules.filter(rule => ids.has(rule.id));
  const nextRule = {
    ...ruleInput({ ...group, matchType: "prefix", enabled: true }, crypto.randomUUID()),
    source: "manual"
  };
  const rules = [...current.rules.filter(rule => !ids.has(rule.id)), nextRule];
  validate(rules, current.capacity);
  return { group, rules, sources, nextRule };
}

async function previewSuggestion(body) {
  const current = await head();
  const { group, rules } = prepareSuggestion(current, body);
  const examples = body.samples ?? [];
  if (!Array.isArray(examples) || examples.length > 10 || examples.some(item => typeof item !== "string")) invalid();
  const paths = new Set([
    group.path,
    ...group.items.map(item => item.path),
    ...examples.map(item => {
      const { host, path } = extract(item, group.host, true);
      if (host !== group.host) invalid();
      return path;
    })
  ]);
  const oldMatcher = matcher.compile(automation.effectiveRules(current.rules, current.holds), current.whitelist);
  const newMatcher = matcher.compile(automation.effectiveRules(rules, current.holds), current.whitelist);
  const now = Date.now();
  const methods = group.method === "*" ? matcher.methods.filter(method => method !== "*") : [group.method];
  const impacts = [...paths].map(path => ({
    path,
    newlyBlocked: methods.filter(
      method =>
        !matcher.findMatch(group.host, method, path, oldMatcher, now) &&
        matcher.findMatch(group.host, method, path, newMatcher, now)
    )
  }));
  return { revision: current._id, group, impacts };
}

async function applySuggestion(req) {
  ensureWriter(req.user);
  if (req.body?.expandedConfirmed !== true) invalid();
  const result = await withPublishLock(async guard => {
    const current = await head();
    const { rules, sources, nextRule } = prepareSuggestion(current, req.body);
    const action = "security.url_blocklist_merge_suggestion";
    return snapshotCommit(
      req,
      current,
      {
        action: "merge_suggestion",
        rules,
        automation: current.automation,
        exclusions: current.exclusions,
        holds: current.holds
      },
      { action, resource: "url-blocklist", target: nextRule.id, before: sources, after: nextRule },
      guard
    );
  });
  notify(result.revision);
  return result;
}

async function listRules(query) {
  const row = await head();
  if (query.revision !== undefined && String(row._id) !== query.revision) throw new AppError(409, "errors.conflict");
  return listing.list(row, query);
}

function observedNodes() {
  return ManagementNode.find({ role: { $in: ["combined", "web"] } })
    .select("nodeId host lastSeenAt draining urlBlocklist")
    .sort({ lastSeenAt: -1 })
    .limit(101)
    .maxTimeMS(1500)
    .lean();
}

async function dashboard({ includeItems = true } = {}) {
  const hosts = managedHosts();
  const [row, nodes, history, deliveries, signalQueue] = await Promise.all([
    head(),
    observedNodes(),
    Snapshot.find().sort({ _id: -1 }).limit(30).select("actor action target restoredFrom createdAt pinnedAt").lean(),
    Delivery.find({ site: { $in: hosts } })
      .sort({ target: 1 })
      .lean(),
    signals.snapshot()
  ]);
  const queued = (row.intents || []).map(automation.jobKey);
  const [tasks, nginxEvidence] = await Promise.all([
    queued.length
      ? CoreJob.find({ dedupeKey: { $in: queued } })
          .select("dedupeKey status lastError runAt attempts maxAttempts leaseUntil")
          .lean()
      : [],
    edgeStatistics.nginxVerifications(deliveries)
  ]);
  const edgeHosts = [...new Set([...hosts, ...deliveries.map(item => item.site)])].sort();
  return {
    revision: row._id,
    advancedPolicy: advancedPolicyEnabled(),
    edgeHosts,
    ...(includeItems ? { items: row.rules } : {}),
    automation: (row.automation || []).map(({ actor, ...item }) => item),
    exclusions: (row.exclusions || []).map(key => {
      const [host, path, method] = key.split(":");
      return { host, path, method };
    }),
    whitelist: row.whitelist || [],
    holds: (row.holds || []).map(({ host, path, method }) => ({ host, path, method })),
    hosts,
    nodes,
    fleet: fleet.observed(nodes, row._id, revisions.digest(row), status(), reviewCapability(row)),
    local: status(),
    redis: { status: cache.redisStatus().status },
    signals: signalQueue,
    ruleCounts: listing.summarize(row.rules),
    quarantine: require("./securityDefense").quarantineStatus(),
    capacity: { ...capacity.report(row.rules, row.capacity, hosts), snapshot: capacity.snapshotBudget(row) },
    capacityPolicy: row.capacity || { total: null, hosts: [] },
    history,
    providers: Object.fromEntries(
      edgeHosts.map(host => [host, observedProviders(host, row._id, deliveries, row.intents, tasks, nginxEvidence)])
    )
  };
}

async function assertV2Write(current, next) {
  const oldTimed = new Map(edgeTimedRules(current).map(rule => [rule.id, rule]));
  let newTimed = false;
  for (const rule of edgeTimedRules(next)) {
    const settings = (next.automation ?? current.automation)?.find(item => item.host === rule.host);
    const changed = !automation.same(rule, oldTimed.get(rule.id));
    if (
      !settings?.actor ||
      (rule.layers.includes("nginx") && !settings.nginx?.length) ||
      (rule.layers.includes("cloudflare") && !settings.zone)
    )
      throw new AppError(409, "url_blocklist.configure_edge_first");
    if (changed && (settings.paused || !configuredSwitch("URL_BLOCKLIST_V2_EDGE_EXPIRY", "edge_expiry")))
      throw new AppError(409, "url_blocklist.edge_expiry_disabled");
    newTimed ||= changed;
  }
  const schemaChanged =
    !automation.same(current.whitelist || [], next.whitelist || []) ||
    !automation.same(current.capacity || null, next.capacity || null);
  const largeSnapshot = next.rules.length > capacity.legacySnapshotRuleLimit;
  if (!newTimed && !schemaChanged && !largeSnapshot && !next.rules.some(matcher.v2Only)) return;
  const advancedMatcher = next.rules.some(rule => rule.matchType === "regex" || matcher.partialWildcard(rule));
  const old = new Map(current.rules.map(rule => [rule.id, rule]));
  const needsV2 = next.rules.some(rule => matcher.v2Only(rule) && !automation.same(rule, old.get(rule.id)));
  if (!newTimed && !needsV2 && !schemaChanged && !largeSnapshot && !advancedMatcher) return;
  await requireV2Fleet(
    current,
    reviewCapability({ ...next, automation: next.automation ?? current.automation }),
    newTimed || needsV2 || schemaChanged || advancedMatcher
  );
}

function edgeTimedRules(snapshot) {
  return automation
    .effectiveRules(snapshot.rules, snapshot.holds)
    .filter(rule => rule.expiresAt && rule.layers.some(layer => layer !== "system"));
}

function reviewCapability(snapshot) {
  if (snapshot.rules.some(rule => rule.matchType === "regex")) return 7;
  if (snapshot.rules.some(matcher.partialWildcard)) return 6;
  if (snapshot.rules.length > capacity.legacySnapshotRuleLimit) return 5;
  if (edgeTimedRules(snapshot).length) return 4;
  return snapshot.automation?.some(item => item.reviewRequired) ? 3 : 2;
}

async function requireV2Fleet(current, minimumCapability, advanced = true) {
  minimumCapability = Math.max(minimumCapability, reviewCapability(current));
  const expected = String(process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  if (advanced && !advancedPolicyEnabled()) throw new AppError(409, "url_blocklist.v2_fleet_required");
  let nodes = await observedNodes();
  if (!expected.length) {
    const identity = require("./runtimeIdentity");
    const standalone =
      process.env.CLUSTER_EXPECTED_NODES === "1" &&
      nodes.length <= 100 &&
      !(await require("../models/VpsNode").exists({ activeRegistration: true, role: "app" }));
    if (!standalone) throw new AppError(409, "url_blocklist.v2_fleet_required");
    nodes = nodes.filter(require("./managementNodes").fresh);
    expected.push(identity.nodeId());
  }
  const result = fleet.observed(nodes, current._id, revisions.digest(current), status(), minimumCapability);
  const members = new Set(nodes.filter(node => !node.draining).map(node => node.nodeId));
  if (result.state !== "observed_in_sync" || expected.length !== members.size || !expected.every(id => members.has(id)))
    throw new AppError(409, "url_blocklist.v2_fleet_required");
}

async function snapshotCommit(req, current, next, details, guard, forceHost) {
  const actor = req.user?._id;
  const revision = current._id + 1;
  const row = {
    _id: revision,
    cacheKey: crypto.randomUUID(),
    whitelist: current.whitelist,
    capacity: current.capacity,
    ...next,
    actor
  };
  validate(row.rules, row.capacity);
  if (row.rules.some(matcher.v2Only) || row.whitelist?.length || row.capacity) row.schemaVersion = 2;
  const effective = automation.effectiveRules(row.rules, row.holds);
  for (const rule of effective) assertLayerCapability(rule);
  assertWhitelist(effective, row.whitelist);
  const expiring = details.action === "security.url_blocklist_expire";
  if (!expiring) await assertV2Write(current, row);
  const planned = automation.planIntents({
    current,
    next: row,
    actor,
    forceHost,
    ...(expiring && { actorForTarget: target => current.automation?.find(item => item.host === target.host)?.actor })
  });
  const changed = new Map(planned.changed.map(target => [automation.targetKey(target), target]));
  for (const target of automation.bindings(row.automation || [])) {
    const { host, layer } = target;
    if (
      !automation.same(automation.layerRules(current.rules, host, layer), automation.layerRules(row.rules, host, layer))
    )
      changed.set(automation.targetKey(target), target);
  }
  // The scheduler only disables expired rules. The delivery worker still checks the binding owner's rights.
  if (!expiring) for (const target of changed.values()) await authorizeTarget(req.user, target);
  row.intents = planned.intents;
  if (capacity.snapshotBudget(row).remaining < 0) throw new AppError(413, "errors.validation");
  return audit.operation(req, details, async () => {
    guard.assert();
    let saved;
    try {
      saved = (await Snapshot.create(row)).toObject();
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "errors.conflict");
      throw error;
    }
    adopt(saved);
    cache.set(snapshotNamespace, snapshotKey(revision, saved.cacheKey), saved);
    await shareRevision(saved, verifiedDigest).catch(error => {
      degraded = true;
      logger.warn("security.url_blocklist_revision_publish_failed", { code: error.message });
    });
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
  ensureWriter(req.user);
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
    let restoredRule;
    if (action === "create") {
      target = crypto.randomUUID();
      rules.push(ruleInput(req.body.rule || {}, target));
    }
    if (action === "edit") {
      const { source, reason } = current.rules[index];
      const existing = current.rules[index];
      const values = req.body.rule || {};
      rules[index] = {
        ...ruleInput(
          {
            matchType: existing.matchType,
            caseSensitive: existing.caseSensitive,
            expiresAt: existing.expiresAt?.toISOString(),
            ...values
          },
          id
        ),
        source,
        reason
      };
    }
    if (action === "remove") rules.splice(index, 1);
    if (action === "restore") {
      restoredFrom = req.body.restore;
      if (!Number.isSafeInteger(restoredFrom) || restoredFrom < 0 || restoredFrom >= base) invalid();
      const previous = restoredFrom === 0 ? { rules: initialRules() } : await Snapshot.findById(restoredFrom).lean();
      if (!previous) throw new AppError(404, "errors.not_found");
      const ruleId = req.body.ruleId;
      if (ruleId === undefined) rules = previous.rules;
      else {
        if (typeof ruleId !== "string" || !/^(?:xmlrpc-example|[0-9a-f-]{36})$/i.test(ruleId)) invalid();
        restoredRule = previous.rules.find(rule => rule.id === ruleId);
        if (!restoredRule) throw new AppError(404, "errors.not_found");
        target = ruleId;
        const position = rules.findIndex(rule => rule.id === ruleId);
        if (position < 0) rules.push(restoredRule);
        else rules[position] = restoredRule;
      }
    }
    validate(rules, current.capacity);
    const changed = restoredRule || (["create", "edit"].includes(action) && rules.find(rule => rule.id === target));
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
      before: restoredRule
        ? current.rules.find(rule => rule.id === target)
        : action === "restore"
          ? current.rules
          : current.rules[index],
      after: restoredRule || (action === "restore" ? rules : rules.find(rule => rule.id === target)),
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

async function prepareBatch(user, current, input) {
  ensureWriter(user);
  const { action, ids, confirmedEdgeOnly } = input;
  if (
    !["enable", "disable", "remove", "layers", "expiration"].includes(action) ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.some(id => typeof id !== "string" || !/^(?:xmlrpc-example|[0-9a-f-]{36})$/i.test(id)) ||
    new Set(ids).size !== ids.length
  )
    invalid();
  const selected = new Set(ids);
  const before = current.rules.filter(rule => selected.has(rule.id));
  if (ids.length !== before.length) throw new AppError(404, "errors.not_found");
  const after =
    action === "remove"
      ? []
      : before.map(rule => ({
          ...ruleInput(
            {
              ...rule,
              expiresAt: rule.expiresAt?.toISOString(),
              ...(action === "enable" || action === "disable" ? { enabled: action === "enable" } : {}),
              ...(action === "layers" ? { layers: input.layers } : {}),
              ...(action === "expiration" ? { expiresAt: input.expiresAt } : {})
            },
            rule.id
          ),
          source: rule.source,
          reason: rule.reason
        }));
  if (
    (action === "layers" && !Array.isArray(input.layers)) ||
    (action === "expiration" && input.expiresAt === undefined)
  )
    invalid();
  const byId = new Map(after.map(rule => [rule.id, rule]));
  const rules = current.rules.flatMap(rule =>
    selected.has(rule.id) ? (byId.has(rule.id) ? [byId.get(rule.id)] : []) : [rule]
  );
  validate(rules, current.capacity);
  const exclusions = new Set(current.exclusions || []);
  const targets = new Map();
  let requiresEdgeConfirmation = false;
  for (const rule of [...before, ...after]) {
    if (!rule.enabled) continue;
    const settings = current.automation?.find(item => item.host === rule.host);
    if (rule.layers.includes("nginx")) {
      if (!settings?.nginx?.length) throw new AppError(409, "url_blocklist.configure_edge_first");
      for (const target of settings.nginx) targets.set("nginx:" + target, { layer: "nginx", target });
    }
    if (rule.layers.includes("cloudflare") && !settings?.zone)
      throw new AppError(409, "url_blocklist.configure_edge_first");
  }
  for (const rule of after) {
    if (rule.enabled && !rule.layers.includes("system")) requiresEdgeConfirmation = true;
  }
  for (const rule of before) {
    if (rule.source === "automatic" && !byId.get(rule.id)?.enabled) exclusions.add(automation.signature(rule));
  }
  if (exclusions.size > 1000) throw new AppError(409, "url_blocklist.exclusions_limit");
  for (const target of targets.values()) await authorizeTarget(user, target);
  const holds = automation.transitionHolds(current.rules, rules, current.holds, user._id);
  for (const rule of automation.effectiveRules(rules, holds)) assertLayerCapability(rule);
  return { rules, before, after, holds, exclusions: [...exclusions], requiresEdgeConfirmation, confirmedEdgeOnly };
}

async function batch(req, commit) {
  const input = req.body || {};
  const { revision } = input;
  if (!Number.isSafeInteger(revision) || revision < 0) invalid();
  const execute = async guard => {
    const current = await head();
    if (current._id !== revision) throw new AppError(409, "errors.conflict");
    const plan = await prepareBatch(req.user, current, input);
    if (!commit) {
      await assertV2Write(current, { ...plan, whitelist: current.whitelist, capacity: current.capacity });
      assertWhitelist(automation.effectiveRules(plan.rules, plan.holds), current.whitelist);
      return {
        revision,
        items: plan.before.map(rule => ({ before: rule, after: plan.after.find(next => next.id === rule.id) || null })),
        requiresEdgeConfirmation: plan.requiresEdgeConfirmation
      };
    }
    if (input.confirmed !== true) invalid();
    if (plan.requiresEdgeConfirmation && plan.confirmedEdgeOnly !== true)
      throw new AppError(409, "url_blocklist.confirm_edge_only");
    const action = "security.url_blocklist_bulk_" + input.action;
    return snapshotCommit(
      req,
      current,
      { rules: plan.rules, holds: plan.holds, exclusions: plan.exclusions, action, automation: current.automation },
      {
        action,
        resource: "url-blocklist",
        target: "batch",
        before: plan.before,
        after: plan.after,
        metadata: { revision: revision + 1 }
      },
      guard
    );
  };
  if (!commit) return execute();
  const result = await systemTasks.observe(
    {
      kind: "security.url_blocklist.sync",
      title: "URL Blocklist",
      actor: req.user._id,
      metadata: { operation: "bulk", revision }
    },
    () => withPublishLock(execute)
  );
  notify(result.revision);
  void tickAutomation();
  return result;
}

async function importRules(req, commit) {
  ensureWriter(req.user);
  const input = req.body || {};
  const { revision } = input;
  if (!Number.isSafeInteger(revision) || revision < 0 || (commit && input.confirmed !== true)) invalid();
  const { rows, errors } = transfer.decode(input);
  const execute = async guard => {
    const current = await head();
    if (current._id !== revision) throw new AppError(409, "errors.conflict");
    const rules = [...current.rules];
    const hosts = managedHosts();
    const addToIndex = ruleIndex(hosts);
    rules.forEach(addToIndex);
    const limits = capacity.report(rules, current.capacity, hosts);
    const byHost = new Map(limits.hosts.map(row => [row.host, row]));
    const imported = [];
    const invalidRows = new Set(errors.map(item => item.row));
    const issues = [...errors];
    for (const { row, value } of rows) {
      if (invalidRows.has(row)) continue;
      try {
        const rule = ruleInput(value, commit ? crypto.randomUUID() : "import-" + row);
        const quota = byHost.get(rule.host);
        if (
          (limits.total.limit !== null && limits.total.used >= limits.total.limit) ||
          (quota.limit !== null && quota.used >= quota.limit)
        )
          throw new AppError(409, "url_blocklist.capacity_exhausted");
        if (rule.enabled) {
          const settings = current.automation?.find(item => item.host === rule.host);
          if (
            (rule.layers.includes("nginx") && !settings?.nginx?.length) ||
            (rule.layers.includes("cloudflare") && !settings?.zone)
          )
            throw new AppError(409, "url_blocklist.configure_edge_first");
          if (rule.layers.includes("nginx"))
            for (const target of settings.nginx) await authorizeTarget(req.user, { layer: "nginx", target });
        }
        addToIndex(rule);
        quota.used++;
        limits.total.used++;
        rules.push(rule);
        imported.push({ row, rule });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        issues.push({ row, error: error.i18nKey });
      }
    }
    const requiresEdgeConfirmation = imported.some(({ rule }) => rule.enabled && !rule.layers.includes("system"));
    if (!commit) {
      if (!issues.length) {
        assertWhitelist(automation.effectiveRules(rules, current.holds), current.whitelist);
        await assertV2Write(current, { rules, whitelist: current.whitelist, capacity: current.capacity });
      }
      return { revision, items: imported, errors: issues, requiresEdgeConfirmation };
    }
    if (issues.length) invalid();
    if (requiresEdgeConfirmation && input.confirmedEdgeOnly !== true)
      throw new AppError(409, "url_blocklist.confirm_edge_only");
    const action = "security.url_blocklist_import";
    return snapshotCommit(
      req,
      current,
      { rules, action, holds: current.holds, exclusions: current.exclusions, automation: current.automation },
      {
        action,
        resource: "url-blocklist",
        target: "import",
        after: imported.map(item => item.rule),
        metadata: { revision: revision + 1 }
      },
      guard
    );
  };
  if (!commit) return execute();
  const result = await systemTasks.observe(
    {
      kind: "security.url_blocklist.sync",
      title: "URL Blocklist",
      actor: req.user._id,
      metadata: { operation: "import", revision }
    },
    () => withPublishLock(execute)
  );
  notify(result.revision);
  void tickAutomation();
  return result;
}

async function exportRules(query) {
  const current = await head();
  if (query.revision !== undefined && query.revision !== String(current._id))
    throw new AppError(409, "errors.conflict");
  const filters = {
    host: query.host,
    layer: query.layer,
    state: query.state,
    q: query.q,
    sort: query.sort,
    direction: query.direction
  };
  const pages = [];
  for (let start = 0; start < Math.max(1, current.rules.length); start += 100)
    pages.push(...listing.list(current, { ...filters, start, limit: 100 }).data);
  const ids = query.ids === undefined ? null : typeof query.ids === "string" ? new Set(query.ids.split(",")) : null;
  if (query.ids !== undefined && !ids) invalid();
  return {
    revision: current._id,
    ...transfer.encode(query.format || "json", ids ? pages.filter(rule => ids.has(rule.id)) : pages)
  };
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

async function prepareWhitelist(current, input, id, remove) {
  if (!Number.isSafeInteger(input.revision) || input.revision < 0 || (remove && !id)) invalid();
  if (current._id !== input.revision) throw new AppError(409, "errors.conflict");
  const whitelist = [...(current.whitelist || [])];
  const index = whitelist.findIndex(item => item.id === id);
  if (id && index === -1) throw new AppError(404, "errors.not_found");
  const before = whitelist[index];
  let after;
  if (remove) whitelist.splice(index, 1);
  else {
    const { host, path } = extract(input.path, input.host);
    const method = input.method ?? "*";
    if (!matcher.methods.includes(method)) invalid();
    if (whitelist.some(item => item.id !== id && item.host === host && item.path === path && item.method === method))
      throw new AppError(409, "url_blocklist.overlap");
    after = { id: id || crypto.randomUUID(), host, path, method };
    if (index === -1) whitelist.push(after);
    else whitelist[index] = after;
  }
  if (whitelist.length > 250) invalid();
  if (after && (await Delivery.exists({ site: after.host })))
    throw new AppError(409, "url_blocklist.unsupported_edge_rule");
  assertWhitelist(automation.effectiveRules(current.rules, current.holds), whitelist);
  return { whitelist, before, after };
}

async function previewWhitelist(input) {
  if (input.remove !== undefined && typeof input.remove !== "boolean") invalid();
  const current = await head();
  const { whitelist, before, after } = await prepareWhitelist(current, input, input.id, input.remove);
  const rules = automation.effectiveRules(current.rules, current.holds);
  const oldMatcher = matcher.compile(rules, current.whitelist);
  const newMatcher = matcher.compile(rules, whitelist);
  const now = Date.now();
  const paths = [...new Map([before, after].filter(Boolean).map(item => [item.host + ":" + item.path, item])).values()];
  return {
    revision: current._id,
    changes: paths.map(({ host, path }) => {
      const methods = matcher.methods.filter(method => method !== "*");
      const evaluated = methods.map(method => ({
        method,
        wasBlocked: Boolean(matcher.findMatch(host, method, path, oldMatcher, now)),
        isBlocked: Boolean(matcher.findMatch(host, method, path, newMatcher, now))
      }));
      return {
        host,
        path,
        startsBlocking: evaluated.filter(item => item.isBlocked && !item.wasBlocked).map(item => item.method),
        stopsBlocking: evaluated.filter(item => item.wasBlocked && !item.isBlocked).map(item => item.method)
      };
    })
  };
}

async function updateWhitelist(req, id, remove = false) {
  ensureWriter(req.user);
  const result = await withPublishLock(async guard => {
    const current = await head();
    const { whitelist, before, after } = await prepareWhitelist(current, req.body || {}, id, remove);
    const action = "security.url_blocklist_whitelist";
    return snapshotCommit(
      req,
      current,
      {
        rules: current.rules,
        action,
        holds: current.holds,
        exclusions: current.exclusions,
        automation: current.automation,
        whitelist
      },
      {
        action,
        resource: "url-blocklist",
        target: (after || before).id,
        before,
        after,
        metadata: { revision: current._id + 1 }
      },
      guard
    );
  });
  notify(result.revision);
  return result;
}

async function updateCapacity(req) {
  ensureWriter(req.user);
  const input = req.body || {};
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) invalid();
  const next = capacity.configure(input, managedHosts());
  const result = await withPublishLock(async guard => {
    const current = await head();
    if (current._id !== input.revision) throw new AppError(409, "errors.conflict");
    const action = "security.url_blocklist_capacity";
    return snapshotCommit(
      req,
      current,
      {
        rules: current.rules,
        action,
        holds: current.holds,
        exclusions: current.exclusions,
        automation: current.automation,
        capacity: next
      },
      {
        action,
        resource: "url-blocklist",
        target: "capacity",
        before: current.capacity,
        after: next,
        metadata: { revision: current._id + 1 }
      },
      guard
    );
  });
  notify(result.revision);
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

async function ruleEdgeEvidence(id, revision) {
  if (!/^(?:xmlrpc-example|[0-9a-f-]{36})$/i.test(id) || !/^(0|[1-9]\d*)$/.test(String(revision))) invalid();
  const current = await head();
  if (String(current._id) !== revision) throw new AppError(409, "errors.conflict");
  const rule = current.rules.find(item => item.id === id && item.enabled && item.layers.includes("cloudflare"));
  if (!rule) throw new AppError(404, "errors.not_found");
  if (expiry.pendingForTarget([rule], rule.host, "cloudflare"))
    return { revision: current._id, state: "awaiting_configuration", observedAt: null, checkedAt: new Date() };
  const intent = current.intents?.find(item => item.host === rule.host && item.layer === "cloudflare");
  const observed = intent
    ? await cloudflareDelivery.evidence(intent, rule, intent.createdAt || current.createdAt)
    : { state: "awaiting_configuration", observedAt: null, checkedAt: new Date() };
  return { revision: current._id, desired: intent?.revision ?? null, ...observed };
}

function publicDelivery(row, revision, nginxVerification) {
  if (!row) return null;
  let state = row.state === "configured" && row.verified !== revision ? "pending" : row.state;
  let error = row.error || "";
  if (nginxVerification?.state === "drift") {
    state = "drift";
    error = "nginx_live_drift";
  } else if (state === "configured" && nginxVerification?.state === "unavailable") {
    state = "awaiting_verification";
    error = "nginx_live_unavailable";
  } else if (row.layer === "cloudflare" && state === "configured" && edgeReviewEnabled()) {
    const connection = cfConnection.settings();
    if (connection.zoneId && row.target !== connection.zoneId) {
      state = "drift";
      error = "zone_changed";
    } else if (Date.now() - new Date(row.checkedAt || 0).getTime() > 2 * edgeReviewInterval) {
      state = "awaiting_verification";
      error = "edge_readback_stale";
    }
  }
  const configured = state === "configured" && !row.pending;
  const knownEmpty =
    row.layer === "nginx"
      ? row.observed?.hasRules === false
      : Array.isArray(row.observed?.rules) && row.observed.rules.length === 0;
  return {
    host: row.site,
    target: row.target,
    desired: revision,
    verified: row.verified,
    checkedAt: row.checkedAt,
    retryAt: row.retryAt,
    taskId: row.taskId,
    state,
    error,
    ...(nginxVerification ? { nginxVerification } : {}),
    pending: Boolean(row.pending),
    configEmpty: configured && knownEmpty,
    previousActive: row.verified !== revision && Boolean(row.observed?.hasRules || row.observed?.rules?.length)
  };
}

function observedProviders(host, revision, deliveries, intents = [], tasks = [], nginxEvidence = new Map()) {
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
  status.nginx.nodes = matching
    .filter(row => row.layer === "nginx")
    .map(row => publicDelivery(row, revisionFor(row), nginxEvidence.get(row._id)));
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
    item.job = { status: job.status, attempts: job.attempts, maxAttempts: job.maxAttempts, leaseUntil: job.leaseUntil };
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
        const evidence =
          layer === "nginx" && !apply && result ? await edgeStatistics.nginxVerifications([result]) : null;
        return publicDelivery(result, snapshot._id, evidence?.get(result?._id));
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
    (input.reviewRequired !== undefined && typeof input.reviewRequired !== "boolean") ||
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
    const reviewRequired = req.body.reviewRequired ?? previous?.reviewRequired ?? false;
    if (reviewRequired && options.sensitiveEnabled && !paused) await requireV2Fleet(current, 3);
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
    if (reviewRequired) settings.reviewRequired = true;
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
  signals.record({ host, path, method: "*", reason, generation: settings.generation });
}

function canAddSensitive(current, signal, settings) {
  return (
    managedHosts().includes(signal.host) &&
    automation.candidateAllowed(signal, settings, current.exclusions || [], current.rules) &&
    !current.whitelist?.some(item => item.host === signal.host && item.path === signal.path)
  );
}

async function listSignalReviews() {
  const current = await head();
  const generations = new Map(
    (current.automation || [])
      .filter(item => item.sensitiveEnabled && !item.paused && item.reviewRequired)
      .map(item => [item.host, item.generation])
  );
  if (generations.size && !cache.redisStatus().connected) throw new AppError(503, "errors.service_unavailable");
  const items = generations.size ? await signals.listReview(Object.fromEntries(generations)) : [];
  return { revision: current._id, items };
}

async function reviewSignal(req, id) {
  ensureWriter(req.user);
  const { revision, decision } = req.body || {};
  if (!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(revision) || !["approve", "reject"].includes(decision))
    invalid();
  if (!cache.redisStatus().connected) throw new AppError(503, "errors.service_unavailable");
  const result = await withPublishLock(async guard => {
    const current = await head();
    const item = await signals.getReview(id);
    if (current._id !== revision || !item) throw new AppError(409, "errors.conflict");
    const { signal, raw } = item;
    const settings = current.automation?.find(option => option.host === signal.host);
    if (!settings?.reviewRequired || settings.generation !== signal.generation)
      throw new AppError(409, "errors.conflict");
    if (decision === "approve") {
      if (!canAddSensitive(current, signal, settings)) throw new AppError(409, "errors.conflict");
      await requireV2Fleet(current, 3);
      await activeActor(settings.actor);
      for (const target of settings.layers.includes("nginx") ? settings.nginx : [])
        await authorizeTarget(req.user, { layer: "nginx", target });
    }
    return audit.operation(
      req,
      {
        action: "security.url_blocklist_signal_" + decision,
        resource: "url-blocklist",
        target: id,
        metadata: { revision, host: signal.host, path: signal.path }
      },
      async () => {
        guard.assert();
        if (!(await signals.decide(id, raw, decision, String(req.user._id))))
          throw new AppError(409, "errors.conflict");
        return { decision };
      }
    );
  });
  void tickAutomation();
  return result;
}

async function addSensitive(signal) {
  return lock.run(
    "security.url_blocklist",
    async guard => {
      const current = await head();
      const settings = current.automation?.find(item => item.host === signal.host);
      if (settings?.generation !== signal.generation) return { dead: { reason: "stale_generation", at: Date.now() } };
      if (!canAddSensitive(current, signal, settings)) return;
      const user = await activeActor(settings.actor);
      const target = crypto.randomUUID();
      const { host, path, method, reason } = signal;
      const rule = {
        ...ruleInput({ host, path, method, layers: settings.layers, enabled: true }, target),
        source: "automatic",
        reason
      };
      const rules = [...current.rules, rule];
      try {
        validate(rules, current.capacity);
      } catch (error) {
        if (error.i18nKey === "url_blocklist.capacity_exhausted")
          return { dead: { reason: "capacity_exhausted", at: Date.now() } };
        throw error;
      }
      if (settings.reviewRequired && !signal.approvedBy) {
        return { next: { ...signal, waitingReview: true, due: signal.expiresAt } };
      }
      if (settings.reviewRequired) {
        await requireV2Fleet(current, 3);
        const reviewer = await activeActor(signal.approvedBy);
        for (const target of settings.layers.includes("nginx") ? settings.nginx : [])
          await authorizeTarget(reviewer, { layer: "nginx", target });
      }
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

async function enqueueDeliveries(snapshot, guard) {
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
    guard?.assert();
    if (!present.has(dedupeKey))
      await jobs.enqueue(automation.kind, intent, { dedupeKey, createdBy: intent.actor, maxAttempts: 10 });
  }
}

async function expireDueRules(schedulerGuard) {
  if (nextExpiryAt > Date.now()) return;
  const action = "security.url_blocklist_expire";
  const result = await withPublishLock(async guard => {
    schedulerGuard.assert();
    const current = await head();
    const { rules, expired } = expiry.apply(current.rules);
    if (!expired.length) return;
    const expiredIds = new Set(expired);
    const before = new Map(
      automation
        .effectiveRules(current.rules, current.holds)
        .filter(rule => expiredIds.has(rule.id))
        .map(rule => [rule.id, rule])
    );
    const expiredScopes = new Set([...before.values()].map(automation.signature));
    const targets = automation.bindings(current.automation || []);
    const revisions = rules.map(rule => {
      const effective = before.get(rule.id);
      if (!effective) return rule;
      const expiredTargets = targets.filter(
        target => target.host === rule.host && effective.layers.includes(target.layer)
      );
      return expiredTargets.length ? { ...rule, expiredRevision: current._id + 1, expiredTargets } : rule;
    });
    return systemTasks.run(
      { kind: action, title: "URL Blocklist expiry", metadata: { revision: current._id, rules: expired.length } },
      async task => {
        task.assertLease();
        schedulerGuard.assert();
        return snapshotCommit(
          {},
          current,
          {
            action: "expire",
            rules: revisions,
            automation: current.automation,
            holds: (current.holds || []).filter(hold => !expiredScopes.has(automation.signature(hold))),
            exclusions: current.exclusions
          },
          {
            action,
            resource: "url-blocklist",
            target: String(current._id + 1),
            before: current.rules.filter(rule => expiredIds.has(rule.id)),
            after: revisions.filter(rule => expiredIds.has(rule.id)),
            metadata: { revision: current._id + 1, expired }
          },
          {
            assert() {
              schedulerGuard.assert();
              task.assertLease();
              guard.assert();
            }
          }
        );
      }
    );
  });
  if (result) notify(result.revision);
}

function tickAutomation() {
  if (automationRun || stopped) return automationRun;
  automationRun = (async () => {
    const expiryDue = nextExpiryAt <= Date.now();
    if (!expiryDue && !hasAutomationWork && !hasAutomationSettings && !signals.status().localBuffered) return;
    const redis = cache.redisStatus();
    if (redis.connected) {
      await signals.flush();
      const won = await signals.acquireSchedule(hasAutomationWork || expiryDue);
      if (!won) return;
    } else {
      if (!expiryDue && !hasAutomationWork && !signals.status().localBuffered) return;
      if (Date.now() < nextOfflineAutomation && !signals.status().localBuffered) return;
      nextOfflineAutomation = Date.now() + 15000 + Math.random() * 5000;
    }
    await lock.run(
      "security.url_blocklist_automation",
      async guard => {
        await expireDueRules(guard);
        await signals.consume(addSensitive, guard, redis.connected);
        guard.assert();
        if (!hasAutomationWork) return;
        const snapshot = await head();
        await enqueueDeliveries(snapshot, guard);
        if (snapshot.holds?.length) await settleTransitions(snapshot, guard);
      },
      { key: automation.lockKey + ":scheduler", busyMessage: "errors.conflict" }
    );
  })()
    .catch(error => {
      if (!["operation_lock_busy", "CACHE_REDIS_UNAVAILABLE"].includes(error.code))
        logger.warn("security.url_blocklist_automation_failed", { code: error.i18nKey || error.code });
    })
    .finally(() => {
      automationRun = null;
    });
  return automationRun;
}

function tickEdgeReview() {
  if (edgeReviewRun || stopped || !edgeReviewEnabled()) return edgeReviewRun;
  const now = Date.now();
  if (now < nextEdgeReview || !cache.redisStatus().connected) return;
  nextEdgeReview = now + 60000;
  edgeReviewRun = (async () => {
    const connection = cfConnection.settings();
    if (!connection.enabled || !connection.hasToken || !/^[a-f0-9]{32}$/.test(connection.zoneId)) return;
    // The scheduler lease admits at most one provider read per minute across the Fleet.
    if (!(await maintenanceSlot("edge-review", 60))) return;
    await withPublishLock(async guard => {
      const row = await Delivery.findOne({
        layer: "cloudflare",
        site: { $in: managedHosts() },
        target: connection.zoneId,
        state: { $in: ["configured", "drift", "failed", "rolled_back"] },
        pending: null,
        $and: [
          { $or: [{ checkedAt: null }, { checkedAt: { $lte: new Date(now - edgeReviewInterval) } }] },
          { $or: [{ retryAt: null }, { retryAt: { $lte: new Date(now) } }] }
        ]
      })
        .sort({ checkedAt: 1, _id: 1 })
        .lean()
        .maxTimeMS(1500);
      if (!row) return;
      const current = await head();
      const revision = current.intents?.find(item => item.layer === "cloudflare" && item.host === row.site)?.revision;
      guard.assert();
      await cloudflareDelivery.observe(
        row.site,
        {
          _id: revision ?? current._id,
          rules: automation.effectiveRules(current.rules, current.holds)
        },
        false,
        undefined,
        row.target
      );
      notify(current._id);
    });
  })()
    .catch(error => {
      if (!["operation_lock_busy", "CACHE_REDIS_UNAVAILABLE"].includes(error.code))
        logger.warn("security.url_blocklist_edge_review_failed", { code: error.i18nKey || error.code });
    })
    .finally(() => {
      edgeReviewRun = null;
    });
  return edgeReviewRun;
}

async function maintenanceSlot(name, seconds) {
  const result = await cache.runSharedScript(
    namespace,
    "return redis.call('SET',KEYS[1],'1','NX','EX',tonumber(ARGV[1])) and 1 or 0",
    [name],
    [seconds]
  );
  return result === 1;
}

function tickRetentionReview() {
  if (retentionReview || stopped || !configuredSwitch("URL_BLOCKLIST_V2_RETENTION_PREVIEW", "retention_preview"))
    return retentionReview;
  const now = Date.now();
  if (now < nextRetentionReview || !cache.redisStatus().connected) return;
  nextRetentionReview = now + 60000;
  retentionReview = (async () => {
    if (!(await maintenanceSlot("retention-review", 86400))) return;
    const plan = await history.retentionPreview(await head(), now);
    const metadata = { revision: plan.revision, state: plan.state, candidates: plan.candidates.length };
    const action = "security.url_blocklist_history_preview";
    await audit.operation({}, { action, resource: "url-blocklist", metadata }, () => metadata);
  })()
    .catch(error =>
      logger.warn("security.url_blocklist_retention_review_failed", { code: error.i18nKey || error.code })
    )
    .finally(() => {
      retentionReview = null;
    });
  return retentionReview;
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

async function settleTransitions(snapshot, schedulerGuard) {
  const nodes = await observedNodes();
  const system = fleet.observed(nodes, snapshot._id, revisions.digest(snapshot), status()).state === "observed_in_sync";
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
      schedulerGuard?.assert();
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
  batch,
  dashboard,
  listRules,
  listSignalReviews,
  reviewSignal,
  stats,
  revisionDiff,
  retentionPreview,
  applyRetention,
  pinSnapshot,
  suggestions,
  previewSuggestion,
  applySuggestion,
  edgePreview,
  exportRules,
  importRules,
  init,
  inspectEdge,
  ruleEdgeEvidence,
  nginxTargets,
  preview,
  previewWhitelist,
  publish,
  reconcile,
  retry,
  startNginxBootstrap: nginxDelivery.bootstrap,
  status,
  health,
  healthSummary,
  stop,
  syncDelivery,
  configureAutomation,
  updateWhitelist,
  updateCapacity,
  observeSensitive
};
