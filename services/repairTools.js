const fs = require("node:fs/promises");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");
const Config = require("../models/Config");
const User = require("../models/User");
const SiteLayout = require("../models/SiteLayout");
const SiteLayoutVersion = require("../models/SiteLayoutVersion");
const storage = require("./storage");
const config = require("./config");
const AppError = require("./appError");
const cache = require("./cache");
const studioSnapshots = require("./studioSnapshots");

const GRACE_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 10000;
const CACHE_NAMESPACE = "repair";
const MODELS_DIR = path.resolve(__dirname, "../models");
cache.configure(CACHE_NAMESPACE, { ttlMs: CACHE_MS, maxEntries: 2 });
let pending = null;

const TOOLS = Object.freeze([
  {
    id: "cache_rebuild",
    name: "Rebuild runtime caches",
    description: "Reload Config, Permission Engine, Feature Flags and clear user/addon/module caches.",
    destructive: false,
    risk: "low",
    autoSafe: true
  },
  {
    id: "cache_reconnect",
    name: "Reconnect distributed cache",
    description: "Ping/reconnect Redis through Core Cache without clearing persistent data.",
    destructive: false,
    risk: "low",
    autoSafe: true
  },
  {
    id: "expired_auth_cleanup",
    name: "Cleanup expired auth records",
    description:
      "Remove expired sessions, one-time tokens, login approvals, passkey challenges and expired runtime locks.",
    destructive: true,
    risk: "low"
  },
  {
    id: "missing_indexes",
    name: "Create missing database indexes",
    description: "Create schema indexes that are missing. Extra indexes are reported but never dropped.",
    destructive: false,
    risk: "medium"
  },
  {
    id: "config_repair",
    name: "Repair unsafe Config flags",
    description: "Disable public exposure for sensitive Config keys and report invalid stored value types.",
    destructive: false,
    risk: "low"
  },
  {
    id: "orphan_media_cleanup",
    name: "Cleanup orphan Core Storage media",
    description:
      "Use the Storage lifecycle manifest with two scans, 24-hour grace and explicit approval; this legacy action cannot delete media.",
    destructive: true,
    risk: "medium"
  }
]);

function tool(id) {
  const item = TOOLS.find(entry => entry.id === String(id || ""));
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}

async function loadAllModels() {
  for (const entry of await fs.readdir(MODELS_DIR, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
    require(path.join(MODELS_DIR, entry.name));
  }
  return mongoose.modelNames().sort();
}

function valueMatchesType(value, type) {
  if (type === "null") return value === null;
  if (type === "string") return typeof value === "string";
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (type === "array") return Array.isArray(value);
  if (type === "object") return Boolean(value && typeof value === "object" && !Array.isArray(value));
  return false;
}

async function inspectConfig() {
  const items = await Config.find({}).select("key value type public -_id").sort({ key: 1 }).lean();
  const unsafePublic = items
    .filter(item => item.public === true && config.isSensitiveKey(item.key))
    .map(item => item.key);
  const invalid = items
    .filter(item => !valueMatchesType(item.value, item.type))
    .map(item => ({
      key: item.key,
      type: item.type,
      actual: item.value === null ? "null" : Array.isArray(item.value) ? "array" : typeof item.value
    }));
  return {
    candidateCount: unsafePublic.length + invalid.length,
    unsafePublic,
    invalid
  };
}

const EXPIRED_MODELS = Object.freeze([
  ["AuthSession", "../models/AuthSession"],
  ["AuthToken", "../models/AuthToken"],
  ["LoginApproval", "../models/LoginApproval"],
  ["PasskeyChallenge", "../models/PasskeyChallenge"],
  ["PushSubscription", "../models/PushSubscription"],
  ["AddonLock", "../models/AddonLock"],
  ["OperationLock", "../models/OperationLock"]
]);

function expiredModels() {
  return EXPIRED_MODELS.map(([name, file]) => [name, require(file)]);
}

async function inspectExpired(now = new Date()) {
  const details = {};
  let candidateCount = 0;
  for (const [name, Model] of expiredModels()) {
    const count = await Model.countDocuments({ expiresAt: { $lte: now } });
    details[name] = count;
    candidateCount += count;
  }
  return { candidateCount, details };
}

function indexKeySignature(value) {
  return JSON.stringify(Object.entries(value || {}));
}

async function sameIndexCollation(Model, actual, requested) {
  if (isDeepStrictEqual(actual ?? null, requested ?? null)) return true;
  if (!actual || !requested?.locale || Object.keys(requested).some(key => requested[key] !== actual[key])) return false;

  // listIndexes includes ICU defaults that vary by locale. Ask the same server to
  // expand the schema options without running a query or changing an index.
  try {
    const { queryPlanner } = await Model.db.db.command({
      explain: { find: Model.collection.name, filter: {}, limit: 1, collation: requested },
      verbosity: "queryPlanner",
      maxTimeMS: 2500
    });
    return isDeepStrictEqual(queryPlanner?.collation, actual);
  } catch {
    // An unavailable planner cannot authorize a TTL change on this index.
    return false;
  }
}

async function indexOptionConflict(Model, current, desired) {
  if (current.expireAfterSeconds !== undefined && desired.expireAfterSeconds === undefined) return "expireAfterSeconds";
  for (const key of ["unique", "sparse"]) {
    if (Boolean(current?.[key]) !== Boolean(desired?.[key])) return key;
  }
  if (
    JSON.stringify(current.partialFilterExpression ?? null) !== JSON.stringify(desired.partialFilterExpression ?? null)
  )
    return "partialFilterExpression";
  if (!(await sameIndexCollation(Model, current.collation, desired.collation))) return "collation";
  return "";
}

async function indexPlan(Model) {
  const schemaIndexes = Model.schema.indexes();
  const dbIndexes = await Model.collection.indexes({ maxTimeMS: 2500 }).catch(error => {
    if (Number(error.code) === 26) return [];
    throw error;
  });
  const byKey = new Map(dbIndexes.map(item => [indexKeySignature(item.key), item]));
  const schemaKeys = new Set();
  const missing = [];
  const ttlDrift = [];
  const conflicts = [];

  for (const [keys, options = {}] of schemaIndexes) {
    const signature = indexKeySignature(keys);
    schemaKeys.add(signature);
    const current = byKey.get(signature);
    if (!current) {
      missing.push({ keys, options });
      continue;
    }

    const option = await indexOptionConflict(Model, current, options);
    if (option) {
      conflicts.push({ name: current.name, keys, option });
      continue;
    }

    if (
      options.expireAfterSeconds !== undefined &&
      Number(current.expireAfterSeconds) !== Number(options.expireAfterSeconds)
    ) {
      ttlDrift.push({
        name: current.name,
        keys,
        from: current.expireAfterSeconds ?? null,
        to: Number(options.expireAfterSeconds)
      });
      continue;
    }
  }

  const extra = dbIndexes
    .filter(item => item.name !== "_id_" && !schemaKeys.has(indexKeySignature(item.key)))
    .map(item => item.name);

  return { missing, ttlDrift, conflicts, extra };
}

async function inspectIndexes({ deadline = Infinity, loadModels = true } = {}) {
  if (loadModels) await loadAllModels();
  const models = [];
  let candidateCount = 0;
  let extraCount = 0;
  let conflictCount = 0;
  let ttlDriftCount = 0;

  for (const name of mongoose.modelNames().sort()) {
    if (Date.now() >= deadline) {
      models.push({ name, error: "scan_time_budget" });
      break;
    }
    const Model = mongoose.model(name);
    try {
      const plan = await indexPlan(Model);
      const candidates = plan.missing.length + plan.ttlDrift.length;
      candidateCount += candidates;
      extraCount += plan.extra.length;
      conflictCount += plan.conflicts.length;
      ttlDriftCount += plan.ttlDrift.length;
      if (candidates || plan.extra.length || plan.conflicts.length) {
        models.push({
          name,
          collection: Model.collection.name,
          missingDetails: plan.missing,
          ttlDetails: plan.ttlDrift,
          conflictDetails: plan.conflicts,
          extraIndexes: plan.extra,
          missing: plan.missing.length,
          ttlDrift: plan.ttlDrift.length,
          conflicts: plan.conflicts.length,
          extra: plan.extra.length
        });
      }
    } catch (error) {
      models.push({
        name,
        missing: 0,
        ttlDrift: 0,
        conflicts: 0,
        extra: 0,
        error: String(error?.message || error).slice(0, 240)
      });
    }
  }

  return { candidateCount, ttlDriftCount, conflictCount, extraCount, models };
}

function collectUrls(value, output) {
  if (typeof value === "string") {
    const matches = value.match(/\/uploads\/[A-Za-z0-9%._~!$&()*+,;=:@/-]+/g) || [];
    for (const match of matches) {
      try {
        const parsed = storage.parseUrl(match);
        if (
          parsed &&
          (parsed.namespace === "avatars" || parsed.namespace === "site" || parsed.namespace.startsWith("site/"))
        ) {
          output.add(storage.url(parsed.namespace, parsed.name));
        }
      } catch {}
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectUrls(item, output);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectUrls(item, output);
  }
}

async function collectSnapshotUrls(value, output, seen = new Set()) {
  if (studioSnapshots.isStored(value)) {
    if (!seen.has(value.bundle)) {
      collectUrls(await studioSnapshots.open(value), output);
      seen.add(value.bundle);
    }
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) await collectSnapshotUrls(item, output, seen);
  } else {
    collectUrls(value, output);
  }
}

async function referencedMedia() {
  const refs = new Set();
  const [users, configs, layout, versions] = await Promise.all([
    User.find({ avatar: /^\/uploads\// })
      .select("avatar -_id")
      .lean(),
    Config.find({}).select("value -_id").lean(),
    SiteLayout.find({}).select("draft published history -_id").lean(),
    SiteLayoutVersion.find({}).select("layout -_id").lean()
  ]);
  const seen = new Set();
  for (const item of users) collectUrls(item.avatar, refs);
  for (const item of configs) await collectSnapshotUrls(item.value, refs, seen);
  for (const item of layout) await collectSnapshotUrls(item, refs, seen);
  for (const item of versions) await collectSnapshotUrls(item.layout, refs, seen);
  for await (const item of require("../models/StudioWorkspace").find().select("draft base").lean().cursor())
    await collectSnapshotUrls(item, refs, seen);
  for await (const item of require("../models/StudioReview").find().select("snapshot").lean().cursor())
    await collectSnapshotUrls(item.snapshot, refs, seen);
  // Every theme revision, including inactive and archived copies, owns its media.
  for await (const item of require("../models/StudioTheme").find().select("cover assets draft").lean().cursor())
    await collectSnapshotUrls(item, refs, seen);
  // Keep all personal revisions including archived templates and chunked blocks.
  for await (const item of require("../models/StudioComponent")
    .find({ source: { $exists: true } })
    .select("source")
    .lean()
    .cursor())
    await collectSnapshotUrls(item.source, refs, seen);
  return refs;
}

async function storageFiles(directory = storage.localRoot(), relative = "", output = []) {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return output;
    throw error;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relative ? relative + "/" + entry.name : entry.name;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await storageFiles(target, rel, output);
      continue;
    }
    if (!entry.isFile()) continue;
    const parts = rel.split("/");
    if (!["avatars", "site"].includes(parts[0]) || parts.length < 2) continue;
    const name = parts.pop();
    const namespace = parts.join("/");
    const stat = await fs.stat(target);
    output.push({
      url: storage.url(namespace, name),
      namespace,
      name,
      bytes: stat.size,
      modifiedAt: stat.mtime
    });
  }
  return output;
}

async function orphanCandidates() {
  const [refs, files] = await Promise.all([referencedMedia(), storageFiles()]);
  const cutoff = Date.now() - GRACE_MS;
  return files.filter(item => !refs.has(item.url) && new Date(item.modifiedAt).getTime() <= cutoff);
}

async function inspectOrphans() {
  const candidates = await orphanCandidates();
  return {
    candidateCount: candidates.length,
    bytes: candidates.reduce((sum, item) => sum + item.bytes, 0),
    graceMinutes: 24 * 60,
    requiresManifest: true,
    files: candidates.slice(0, 100)
  };
}

async function preview(id) {
  if (id === "cache_rebuild") return { candidateCount: 0, caches: cache.stats().items.map(item => item.namespace) };
  if (id === "cache_reconnect") {
    const state = cache.stats();
    return {
      candidateCount: state.distributed?.configured && !state.distributed?.connected ? 1 : 0,
      driver: state.driver,
      redis: state.distributed?.status || "disabled"
    };
  }
  if (id === "expired_auth_cleanup") return inspectExpired();
  if (id === "missing_indexes") return inspectIndexes({ deadline: Date.now() + 30000 });
  if (id === "config_repair") return inspectConfig();
  if (id === "orphan_media_cleanup") return inspectOrphans();
  throw new AppError(404, "errors.not_found");
}

async function inspect({ force = false } = {}) {
  if (!force) {
    const cached = cache.get(CACHE_NAMESPACE, "preview");
    if (cached) return cached;
  }
  if (pending) return pending;
  pending = (async () => {
    const items = [];
    for (const definition of TOOLS) {
      try {
        items.push({ ...definition, status: "ready", preview: await preview(definition.id) });
      } catch (error) {
        items.push({
          ...definition,
          status: "degraded",
          error: String(error?.message || error).slice(0, 300),
          preview: { candidateCount: null }
        });
      }
    }
    const snapshot = {
      checkedAt: new Date().toISOString(),
      cacheSeconds: CACHE_MS / 1000,
      summary: {
        total: items.length,
        ready: items.filter(item => item.status === "ready").length,
        degraded: items.filter(item => item.status === "degraded").length,
        candidates: items.reduce((sum, item) => sum + (Number(item.preview?.candidateCount) || 0), 0)
      },
      items
    };
    cache.set(CACHE_NAMESPACE, "preview", snapshot);
    return snapshot;
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

async function rebuildCaches(progress) {
  await progress(15, "clear_cache");
  const result = await cache.rebuildAll();
  await progress(90, "cache_rebuilt");
  return {
    cleared: result.cleared,
    rebuilt: result.reloaded,
    namespaces: cache.stats().namespaces
  };
}

async function reconnectCache(progress) {
  await progress(25, "redis_reconnect");
  const state = await cache.snapshot();
  await progress(90, "redis_checked");
  if (state.distributed?.configured && !state.distributed?.connected) {
    const error = new AppError(503, "errors.service_unavailable");
    error.code = "REDIS_UNAVAILABLE";
    throw error;
  }
  return {
    driver: state.driver,
    fallback: state.fallback,
    redis: state.distributed?.status || "disabled",
    latencyMs: state.distributed?.latencyMs ?? null
  };
}

async function cleanupExpired(progress, { assert, plan } = {}) {
  const now = plan?.cutoff ? new Date(plan.cutoff) : new Date();
  const deleted = {};
  let total = 0;
  const models = expiredModels();
  let done = 0;
  for (const [name, Model] of models) {
    assert?.();
    const filter = { expiresAt: { $lte: now } };
    if (plan?.records) filter._id = { $in: plan.records[name] || [] };
    const result = await Model.deleteMany(filter);
    deleted[name] = result.deletedCount || 0;
    total += deleted[name];
    done += 1;
    await progress(10 + Math.round((done / models.length) * 80), "cleanup_" + name);
  }
  return { deleted: total, details: deleted, before: now };
}

async function createMissingIndexes(progress, { assert, plan: approved } = {}) {
  await loadAllModels();
  const names = mongoose.modelNames().sort();
  const repaired = [];
  const skippedExtras = [];
  const skippedConflicts = [];
  let created = 0;
  let ttlUpdated = 0;
  let processed = 0;

  for (const name of names) {
    const Model = mongoose.model(name);
    const plan = await indexPlan(Model);
    if (approved?.indexes) {
      const target = approved.indexes.find(item => item.name === name);
      plan.missing = plan.missing.filter(item =>
        target?.missingDetails?.some(
          value =>
            JSON.stringify(value.keys) === JSON.stringify(item.keys) &&
            JSON.stringify(value.options ?? {}) === JSON.stringify(item.options ?? {})
        )
      );
      plan.ttlDrift = plan.ttlDrift.filter(item =>
        target?.ttlDetails?.some(value => JSON.stringify(value) === JSON.stringify(item))
      );
    }

    for (const item of plan.missing) {
      assert?.();
      await Model.collection.createIndex(item.keys, item.options || {});
      created += 1;
    }

    for (const item of plan.ttlDrift) {
      assert?.();
      await Model.db.db.command({
        collMod: Model.collection.name,
        index: {
          name: item.name,
          expireAfterSeconds: item.to
        }
      });
      ttlUpdated += 1;
    }

    if (plan.missing.length || plan.ttlDrift.length) {
      repaired.push({
        name,
        created: plan.missing.length,
        ttlUpdated: plan.ttlDrift.length
      });
    }
    if (plan.extra.length) skippedExtras.push({ name, indexes: plan.extra });
    if (plan.conflicts.length) skippedConflicts.push({ name, conflicts: plan.conflicts });

    processed += 1;
    await progress(5 + Math.round((processed / Math.max(1, names.length)) * 90), "indexes_" + name);
  }

  return {
    models: names.length,
    created,
    ttlUpdated,
    repaired,
    skippedExtras,
    skippedConflicts
  };
}

async function repairConfig(progress, { assert, plan } = {}) {
  const state = await inspectConfig();
  await progress(30, "scan_config");
  let repaired = 0;
  if (state.unsafePublic.length) {
    assert?.();
    const keys = plan?.keys || state.unsafePublic;
    const result = await Config.updateMany({ key: { $in: keys }, public: true }, { $set: { public: false } });
    repaired = result.modifiedCount || 0;
  }
  await progress(70, "reload_config");
  await config.refresh();
  require("./moduleRegistry").clear();
  return {
    repaired,
    unsafePublic: state.unsafePublic,
    invalid: state.invalid
  };
}

async function cleanupOrphans() {
  // The old single-scan action cannot substitute for a persisted R7 purge manifest.
  throw new AppError(409, "storage.manifest_required");
}

function taskProgress(stage) {
  if (stage.startsWith("cleanup_")) return { stage: "repair_cleanup" };
  if (stage.startsWith("indexes_")) return { stage: "repair_indexes" };
  return { stage: "repair_" + stage };
}

async function run(id, { progress = async () => {}, assert = () => {}, plan } = {}) {
  assert();
  const definition = tool(id);
  let result;
  if (definition.id === "cache_rebuild") result = await rebuildCaches(progress);
  else if (definition.id === "cache_reconnect") result = await reconnectCache(progress);
  else if (definition.id === "expired_auth_cleanup") result = await cleanupExpired(progress, { assert, plan });
  else if (definition.id === "missing_indexes") result = await createMissingIndexes(progress, { assert, plan });
  else if (definition.id === "config_repair") result = await repairConfig(progress, { assert, plan });
  else if (definition.id === "orphan_media_cleanup") result = await cleanupOrphans(progress);
  else throw new AppError(404, "errors.not_found");
  assert();
  cache.clear(CACHE_NAMESPACE);
  if (definition.id === "missing_indexes") cache.clear("databaseHealth");
  require("./eventBus")
    .emit("repair.completed", { tool: definition.id, result }, { source: "repair" })
    .catch(() => {});
  return { tool: definition.id, ...result };
}

module.exports = {
  TOOLS,
  GRACE_MS,
  tool,
  inspectIndexes,
  indexPlan,
  inspect,
  preview,
  expiredModels,
  inspectExpired,
  run,
  taskProgress,
  referencedMedia,
  collectUrls,
  collectSnapshotUrls,
  valueMatchesType
};
