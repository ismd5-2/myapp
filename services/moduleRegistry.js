const fs = require("node:fs/promises");
const mongoose = require("mongoose");
const semver = require("semver");
const Addon = require("../models/Addon");
const CronJob = require("../models/CronJob");
const app = require("../package.json");
const config = require("./config");
const storage = require("./storage");
const jobQueue = require("./jobQueue");
const migrations = require("./migrations");
const realtime = require("./realtime");
const email = require("./email");
const analyticsToggle = require("./analyticsToggle");
const securityDefense = require("./securityDefense");
const cache = require("./cache");

const CACHE_MS = 5000;
const CACHE_NAMESPACE = "modules";
cache.configure(CACHE_NAMESPACE, { ttlMs: CACHE_MS, maxEntries: 2 });
let pending = null;

const CORE = Object.freeze([
  { id: "database", name: "MongoDB", dependencies: [], critical: true },
  { id: "databaseHealth", name: "Database & Index Health", dependencies: ["database", "repair"], critical: false },
  { id: "cache", name: "Core Cache", dependencies: [], critical: true },
  { id: "config", name: "Config", dependencies: ["database", "cache"], critical: true },
  { id: "permissions", name: "Permission Engine", dependencies: ["database", "config", "cache"], critical: true },
  { id: "events", name: "Event Bus", dependencies: ["database"], critical: true },
  { id: "webhooks", name: "Webhook Platform", dependencies: ["database", "events", "jobs"], critical: false },
  { id: "jobs", name: "Job Queue", dependencies: ["database", "events"], critical: false },
  { id: "migrations", name: "Migration Manager", dependencies: ["database"], critical: true },
  { id: "features", name: "Feature Flags", dependencies: ["database", "events", "cache"], critical: false },
  { id: "incidents", name: "Incident Center", dependencies: ["database"], critical: false },
  { id: "storage", name: "Storage / Media", dependencies: ["config"], critical: true },
  { id: "retention", name: "Data Retention", dependencies: ["database", "config", "events"], critical: false },
  { id: "systemTasks", name: "System Tasks", dependencies: ["database"], critical: false },
  {
    id: "repair",
    name: "Repair Tools",
    dependencies: ["database", "config", "cache", "systemTasks", "storage"],
    critical: false
  },
  {
    id: "autoRecovery",
    name: "Module Auto-Recovery",
    dependencies: ["database", "repair", "systemTasks", "incidents"],
    critical: false
  },
  { id: "cron", name: "Cron Scheduler", dependencies: ["database", "systemTasks", "retention"], critical: false },
  { id: "realtime", name: "Realtime", dependencies: [], critical: false },
  { id: "analytics", name: "Analytics", dependencies: ["database", "config", "realtime"], critical: false },
  { id: "email", name: "Email", dependencies: ["config"], critical: false },
  { id: "notifications", name: "Notifications", dependencies: ["database", "realtime"], critical: false },
  {
    id: "securityDefense",
    name: "Security Defense",
    dependencies: ["database", "config", "incidents"],
    critical: false
  },
  {
    id: "addons",
    name: "Addon Runtime",
    dependencies: ["database", "permissions", "events", "jobs", "features", "incidents"],
    critical: false
  }
]);

function result(status = "healthy", reason = "", details = {}) {
  return { status, reason, details };
}

async function checkCore(id) {
  if (id === "database") {
    return mongoose.connection.readyState === 1
      ? result("healthy", "", { readyState: mongoose.connection.readyState })
      : result("degraded", "database_disconnected", { readyState: mongoose.connection.readyState });
  }

  if (id === "databaseHealth") {
    const snapshot = require("./databaseHealth").snapshot();
    return snapshot
      ? result(snapshot.status === "healthy" ? "healthy" : "degraded", snapshot.status, {
          checkedAt: snapshot.checkedAt
        })
      : result("degraded", "awaiting_sample");
  }
  if (id === "cache") {
    const state = cache.stats();
    const degraded = state.distributed?.configured && !state.distributed?.connected;
    return result(degraded ? "degraded" : "healthy", degraded ? "redis_unavailable" : "", {
      driver: state.driver,
      fallback: state.fallback,
      redis: state.distributed?.status,
      entries: state.totalEntries,
      namespaces: state.namespaces,
      hitRate: state.hitRate
    });
  }

  if (id === "config") {
    const loaded = Boolean(globalThis.configs && typeof globalThis.configs === "object");
    return loaded
      ? result("healthy", "", { keys: Object.keys(globalThis.configs).length })
      : result("degraded", "config_not_loaded");
  }

  if (id === "permissions") {
    const grants = require("./permissionEngine").grants();
    return grants.length ? result("healthy", "", { grants: grants.length }) : result("degraded", "permissions_empty");
  }

  if (id === "webhooks")
    return jobQueue.registered().includes("webhook.deliver")
      ? result("healthy")
      : result("degraded", "webhook_worker_missing");

  if (id === "events") return result("healthy");

  if (id === "jobs") {
    const health = await require("./managementNodes").queueHealth();
    return result(
      health.state === "up" ? "healthy" : "degraded",
      health.state === "up" ? "" : "worker_" + health.state,
      health
    );
  }

  if (id === "migrations") {
    const items = await migrations.list();
    const failed = items.filter(item => ["failed", "interrupted"].includes(item.status)).length;
    const drift = items.filter(item => item.drift).length;
    const pendingCount = items.filter(item => item.status !== "applied").length;
    return failed || drift || pendingCount
      ? result("degraded", failed ? "migration_failed" : drift ? "migration_drift" : "migration_pending", {
          total: items.length,
          failed,
          drift,
          pending: pendingCount
        })
      : result("healthy", "", { total: items.length, failed, drift, pending: pendingCount });
  }

  if (id === "features") {
    const items = await require("./featureFlags").list();
    return result("healthy", "", {
      total: items.length,
      enabled: items.filter(item => item.enabled).length
    });
  }

  if (id === "incidents") return result("healthy");

  if (id === "storage") {
    const driver = storage.driver();
    if (driver === "s3") {
      try {
        await require("./storageS3").health();
        return result("healthy", "", { driver });
      } catch {
        return result("degraded", "storage_unavailable", { driver });
      }
    }
    if (driver !== "local") return result("degraded", "storage_driver_unsupported", { driver });
    try {
      await fs.access(storage.ROOT);
    } catch {
      return result("degraded", "storage_unavailable", { driver });
    }
    return result("healthy", "", { driver, root: storage.ROOT });
  }

  if (id === "retention") {
    const definitions = Object.keys(require("./retention").DEFINITIONS);
    const invalid = definitions.filter(key => {
      const days = require("./retention").days(key);
      return !Number.isInteger(days) || days < 1 || days > 3650;
    });
    return invalid.length
      ? result("degraded", "retention_invalid", { invalid })
      : result("healthy", "", { groups: definitions.length });
  }

  if (id === "systemTasks") return result("healthy");

  if (id === "repair") {
    return result("healthy", "", { tools: require("./repairTools").TOOLS.length });
  }

  if (id === "autoRecovery") {
    const state = await require("./moduleAutoRecovery").status();
    const circuits = state.items.filter(item => item.state === "circuit_open").length;
    return state.enabled
      ? result(circuits ? "degraded" : "healthy", circuits ? "circuit_open" : "", {
          policies: state.safePolicies.length,
          circuits
        })
      : result("disabled", "disabled_by_config", { policies: state.safePolicies.length });
  }

  if (id === "cron") {
    const total = await CronJob.countDocuments({});
    const enabled = await CronJob.countDocuments({ enabled: true });
    return result("healthy", "", { total, enabled });
  }

  if (id === "realtime") {
    if (!realtime.io) return result("degraded", "realtime_not_initialized");
    const cluster = require("./realtimeCluster").stats();
    const degraded = cluster.configured && !cluster.connected;
    return result(degraded ? "degraded" : "healthy", degraded ? "redis_unavailable" : "", {
      connections: realtime.io.sockets.sockets.size,
      cluster: cluster.status,
      driver: cluster.driver,
      published: cluster.published,
      received: cluster.received,
      rateLimitHits: cluster.rateLimitHits
    });
  }

  if (id === "analytics") {
    return analyticsToggle.enabled() ? result("healthy") : result("disabled", "disabled_by_config");
  }

  if (id === "email") {
    const settings = email.smtpSettings();
    const configured = Boolean(settings.host && settings.fromEmail);
    return configured
      ? result("healthy", "", { host: settings.host, port: settings.port })
      : result("disabled", "smtp_not_configured");
  }

  if (id === "notifications") return result("healthy");

  if (id === "securityDefense") {
    const settings = securityDefense.settings();
    return settings.enabled === false
      ? result("disabled", "disabled_by_config")
      : result("healthy", "", { autoLocal: settings.autoLocal !== false });
  }

  if (id === "addons") {
    const total = await Addon.countDocuments({});
    const enabled = await Addon.countDocuments({ enabled: true });
    const failed = await Addon.countDocuments({ lastError: { $nin: ["", null] } });
    const quarantined = await Addon.countDocuments({ "health.status": "quarantined" });
    return result(quarantined ? "degraded" : "healthy", quarantined ? "addon_quarantined" : "", {
      total,
      enabled,
      failed,
      quarantined
    });
  }

  return result("degraded", "unknown_module");
}

async function check(id) {
  const definition = CORE.find(item => item.id === String(id || ""));
  if (!definition) return null;
  try {
    return await checkCore(definition.id);
  } catch (error) {
    return result("degraded", "health_check_failed", {
      error: String(error?.message || error).slice(0, 240)
    });
  }
}

function dependencyState(item, byId) {
  if (item.status === "disabled") return item;
  const broken = item.dependencies
    .map(id => byId.get(id))
    .filter(Boolean)
    .find(dep => dep.status !== "healthy");
  if (!broken) return item;
  return {
    ...item,
    status: "degraded",
    reason: "dependency:" + broken.id + ":" + broken.status
  };
}

function withDependents(items) {
  const dependents = new Map(items.map(item => [item.id, []]));
  for (const item of items) {
    for (const dependency of item.dependencies) {
      if (dependents.has(dependency)) dependents.get(dependency).push(item.id);
    }
  }
  return items.map(item => ({
    ...item,
    dependents: dependents.get(item.id) || []
  }));
}

async function coreModules() {
  const base = [];
  for (const definition of CORE) {
    let health;
    try {
      health = await checkCore(definition.id);
    } catch (error) {
      health = result("degraded", "health_check_failed", {
        error: String(error?.message || error).slice(0, 240)
      });
    }
    base.push({
      id: definition.id,
      name: definition.name,
      type: "core",
      version: app.version,
      coreRange: null,
      critical: definition.critical,
      enabled: health.status !== "disabled",
      dependencies: [...definition.dependencies],
      status: health.status,
      reason: health.reason,
      details: health.details
    });
  }

  const byId = new Map(base.map(item => [item.id, item]));
  let current = base;
  for (let pass = 0; pass < CORE.length; pass += 1) {
    let changed = false;
    current = current.map(item => {
      const next = dependencyState(item, byId);
      if (next.status !== item.status || next.reason !== item.reason) changed = true;
      byId.set(item.id, next);
      return next;
    });
    if (!changed) break;
  }
  return current;
}

async function addonModules(addonsCore) {
  const docs = await Addon.find({})
    .sort({ _id: 1 })
    .select("_id manifest enabled lastError homepage trust health updatedAt")
    .lean();

  return docs.map(doc => {
    const coreRange = String(doc.manifest?.core || "");
    const compatible = Boolean(coreRange && semver.validRange(coreRange) && semver.satisfies(app.version, coreRange));
    let status = doc.enabled ? "healthy" : "disabled";
    let reason = doc.enabled ? "" : "addon_disabled";

    if (doc.health?.status === "quarantined") {
      status = "degraded";
      reason = "addon_quarantined";
    } else if (doc.enabled && !compatible) {
      status = "degraded";
      reason = "core_incompatible";
    } else if (doc.enabled && doc.lastError) {
      status = "degraded";
      reason = "addon_last_error";
    } else if (doc.enabled && addonsCore?.status !== "healthy" && addonsCore?.reason !== "addon_quarantined") {
      status = "degraded";
      reason = "dependency:addons:" + addonsCore.status;
    }

    return {
      id: "addon:" + doc._id,
      name: doc.manifest?.name || doc._id,
      type: "addon",
      addonId: doc._id,
      version: doc.manifest?.version || "",
      coreRange,
      compatible,
      critical: false,
      enabled: doc.enabled === true,
      dependencies: ["addons"],
      dependents: [],
      status,
      reason,
      details: {
        homepage: doc.homepage === true,
        permissions: Array.isArray(doc.manifest?.permissions) ? doc.manifest.permissions.length : 0,
        native: Boolean(doc.manifest?.native),
        trust: doc.trust?.source || "legacy",
        health: doc.health?.status || "unknown",
        failures: Number(doc.health?.failureCount || 0),
        quarantinedAt: doc.health?.quarantinedAt || null,
        lastReason: doc.health?.lastReason || "",
        lastError: doc.lastError || "",
        updatedAt: doc.updatedAt || null
      }
    };
  });
}

function summarize(items) {
  const summary = {
    total: items.length,
    core: 0,
    addons: 0,
    healthy: 0,
    degraded: 0,
    disabled: 0,
    criticalDegraded: 0
  };
  for (const item of items) {
    if (item.type === "core") summary.core += 1;
    else if (item.type === "addon") summary.addons += 1;
    if (item.status === "healthy") summary.healthy += 1;
    else if (item.status === "disabled") summary.disabled += 1;
    else summary.degraded += 1;
    if (item.critical && item.status === "degraded") summary.criticalDegraded += 1;
  }
  return summary;
}

async function snapshot({ force = false } = {}) {
  if (!force) {
    const cached = cache.get(CACHE_NAMESPACE, "snapshot");
    if (cached) return cached;
  }
  if (pending) return pending;

  pending = (async () => {
    const core = await coreModules();
    const addonsCore = core.find(item => item.id === "addons");
    const addons = await addonModules(addonsCore);
    const items = withDependents([...core, ...addons]);
    const snapshot = {
      checkedAt: new Date().toISOString(),
      cacheSeconds: CACHE_MS / 1000,
      coreVersion: app.version,
      summary: summarize(items),
      items
    };
    cache.set(CACHE_NAMESPACE, "snapshot", snapshot);
    return snapshot;
  })();

  try {
    return await pending;
  } finally {
    pending = null;
  }
}

function clear() {
  return cache.clear(CACHE_NAMESPACE);
}

module.exports = {
  CORE,
  check,
  snapshot,
  clear,
  summarize,
  dependencyState,
  withDependents
};
