const fs = require("node:fs/promises");
const path = require("node:path");
const config = require("./config");
const cleanup = require("./cleanup");
const backup = require("./backup");
const AppError = require("./appError");

const DAY_MS = 86400000;
const DEFINITIONS = Object.freeze({
  trash: { key: "trash", label: "Trash", defaultDays: 30, cronTask: "retention_cleanup", kind: "trash" },
  backups: {
    key: "backups",
    label: "Backups",
    defaultDays: 30,
    cronTask: "backup_cleanup",
    kind: "files"
  },
  audit: {
    key: "audit",
    label: "Audit logs",
    defaultDays: 90,
    cronTask: "audit_cleanup",
    kind: "collection",
    model: () => require("../models/AuditLog"),
    field: "createdAt"
  },
  analytics: {
    key: "analytics",
    label: "Analytics",
    defaultDays: 90,
    cronTask: "analytics_cleanup",
    kind: "analytics"
  },
  emails: {
    key: "emails",
    label: "Email history",
    defaultDays: 90,
    cronTask: "email_cleanup",
    kind: "collection",
    model: () => require("../models/EmailLog"),
    field: "createdAt"
  },
  systemLogs: {
    key: "systemLogs",
    label: "System logs",
    defaultDays: 90,
    cronTask: "system_log_cleanup",
    kind: "collection",
    model: () => require("../models/SystemLog"),
    field: "time"
  },
  webhookDeliveries: {
    key: "webhookDeliveries",
    label: "Webhook delivery logs",
    defaultDays: 30,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/WebhookDelivery"),
    field: "finishedAt"
  },
  coreEvents: {
    key: "coreEvents",
    label: "Core events",
    defaultDays: 30,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/CoreEvent"),
    field: "createdAt"
  },
  systemTasks: {
    key: "systemTasks",
    label: "System tasks",
    defaultDays: 30,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/SystemTask"),
    field: "createdAt"
  },
  securityDefense: {
    key: "securityDefense",
    label: "Security defense events",
    defaultDays: 30,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/SecurityDefenseEvent"),
    field: "createdAt"
  },
  capacitySamples: {
    key: "capacitySamples",
    label: "SLO / capacity baseline",
    defaultDays: 30,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/SloCapacitySample"),
    field: "measuredAt"
  },
  userActivity: {
    key: "userActivity",
    label: "User activity",
    defaultDays: 90,
    cronTask: "retention_cleanup",
    kind: "collection",
    model: () => require("../models/UserActivity"),
    field: "createdAt"
  }
});

const LEGACY_TASK_MAP = Object.freeze(
  Object.fromEntries(
    Object.values(DEFINITIONS)
      .filter(item => item.cronTask !== "retention_cleanup")
      .map(item => [item.cronTask, item.key])
  )
);
const CORE_KEYS = Object.freeze(
  Object.values(DEFINITIONS)
    .filter(item => item.cronTask === "retention_cleanup")
    .map(item => item.key)
);

function definition(key) {
  const item = DEFINITIONS[String(key || "")];
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}

function normalizeDays(value, fallback = 30) {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 3650 ? days : fallback;
}

function configKey(key) {
  return "retention_" + definition(key).key + "_days";
}

function days(key) {
  const item = definition(key);
  return normalizeDays(config.get(configKey(key), item.defaultDays), item.defaultDays);
}

function cutoff(key) {
  return new Date(Date.now() - days(key) * DAY_MS);
}

async function init() {
  const CronJob = require("../models/CronJob");
  const entries = [];
  for (const item of Object.values(DEFINITIONS)) {
    const key = configKey(item.key);
    if (config.get(key, null) !== null) continue;
    let value = item.defaultDays;
    if (item.cronTask !== "retention_cleanup") {
      const cron = await CronJob.findOne({ task: item.cronTask }).select("cleanup.retentionDays").lean();
      value = normalizeDays(cron?.cleanup?.retentionDays, item.defaultDays);
    }
    entries.push({
      key,
      value,
      type: "number",
      description: "Retention days for " + item.key,
      public: false
    });
  }
  if (entries.length) await config.setMany(entries);
  await syncCronMirrors();
}

async function syncCronMirrors() {
  const CronJob = require("../models/CronJob");
  const writes = Object.values(DEFINITIONS)
    .filter(item => item.cronTask !== "retention_cleanup")
    .map(item => CronJob.updateMany({ task: item.cronTask }, { $set: { "cleanup.retentionDays": days(item.key) } }));
  await Promise.all(writes);
}

async function save(key, value, { emit = true } = {}) {
  const item = definition(key);
  const retentionDays = normalizeDays(value, 0);
  if (!retentionDays) throw new AppError(400, "errors.validation");
  await config.set(configKey(item.key), retentionDays, "number", "Retention days for " + item.key, false);

  if (item.cronTask !== "retention_cleanup") {
    await require("../models/CronJob").updateMany(
      { task: item.cronTask },
      { $set: { "cleanup.retentionDays": retentionDays } }
    );
  }
  if (emit) {
    require("./eventBus")
      .emit("retention.updated", { key: item.key, days: retentionDays }, { source: "retention" })
      .catch(() => {});
  }
  return serialize(item);
}

async function setDaysByTask(task, value) {
  const key = LEGACY_TASK_MAP[String(task || "")];
  if (!key) return null;
  return save(key, value);
}

function collectionFilter(item) {
  return { [item.field]: { $lt: cutoff(item.key) } };
}

async function collectionEstimate(item) {
  const Model = item.model();
  const filter = collectionFilter(item);
  const [candidateCount, totalCount] = await Promise.all([
    Model.countDocuments(filter),
    Model.estimatedDocumentCount()
  ]);
  let estimatedBytes = 0;
  if (candidateCount && totalCount) {
    try {
      const stats = await Model.db.db.command({ collStats: Model.collection.name });
      const logicalBytes = Number(stats.size) || 0;
      estimatedBytes = Math.round(logicalBytes * Math.min(1, candidateCount / totalCount));
    } catch {}
  }
  return { candidateCount, estimatedBytes };
}

async function analyticsEstimate() {
  const before = cutoff("analytics");
  const entries = [
    [require("../models/Visit"), { createdAt: { $lt: before } }],
    [require("../models/Session"), { lastActivity: { $lt: before } }],
    [require("../models/Visitor"), { lastSeen: { $lt: before } }]
  ];
  let candidateCount = 0;
  let estimatedBytes = 0;
  for (const [Model, filter] of entries) {
    const [candidate, total] = await Promise.all([Model.countDocuments(filter), Model.estimatedDocumentCount()]);
    candidateCount += candidate;
    if (!candidate || !total) continue;
    try {
      const stats = await Model.db.db.command({ collStats: Model.collection.name });
      estimatedBytes += Math.round((Number(stats.size) || 0) * Math.min(1, candidate / total));
    } catch {}
  }
  return { candidateCount, estimatedBytes };
}

async function directoryBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
  for (const entry of entries) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(target);
    else if (entry.isFile()) total += (await fs.stat(target)).size;
  }
  return total;
}

async function backupEstimate() {
  const before = cutoff("backups").getTime();
  const items = (await backup.list()).filter(item => {
    const created = new Date(item.createdAt || 0).getTime();
    return Number.isFinite(created) && created < before;
  });
  let estimatedBytes = 0;
  for (const item of items) estimatedBytes += await directoryBytes(path.join(backup.BACKUP_ROOT, item.id));
  return { candidateCount: items.length, estimatedBytes };
}

async function estimate(key) {
  const item = definition(key);
  if (item.kind === "trash") return require("./trash").estimate(cutoff("trash"));
  if (item.kind === "files") return backupEstimate();
  if (item.kind === "analytics") return analyticsEstimate();
  return collectionEstimate(item);
}

async function serialize(item) {
  const state = await estimate(item.key);
  return {
    key: item.key,
    label: item.label,
    days: days(item.key),
    defaultDays: item.defaultDays,
    cronTask: item.cronTask,
    cutoff: cutoff(item.key),
    ...state
  };
}

async function list() {
  const CronJob = require("../models/CronJob");
  const [items, jobs] = await Promise.all([
    Promise.all(Object.values(DEFINITIONS).map(serialize)),
    CronJob.find({
      task: { $in: [...Object.keys(LEGACY_TASK_MAP), "retention_cleanup"] }
    })
      .select("name task enabled schedule lastRunAt nextRunAt lastStatus")
      .lean()
  ]);
  const byTask = new Map(jobs.map(job => [job.task, job]));
  return items.map(item => {
    const job = byTask.get(item.cronTask);
    return {
      ...item,
      scheduler: job
        ? {
            id: String(job._id),
            name: job.name,
            enabled: job.enabled === true,
            schedule: job.schedule,
            lastRunAt: job.lastRunAt,
            nextRunAt: job.nextRunAt,
            lastStatus: job.lastStatus
          }
        : null
    };
  });
}

async function run(key) {
  const item = definition(key);
  const retentionDays = days(key);
  let result;
  if (item.kind === "trash") result = await require("./trash").purge(cutoff("trash"));
  else if (item.key === "backups") result = await cleanup.backups(retentionDays);
  else if (item.key === "audit") result = await cleanup.audit(retentionDays);
  else if (item.key === "analytics") result = await cleanup.analytics(retentionDays);
  else if (item.key === "emails") result = await cleanup.emails(retentionDays);
  else if (item.key === "systemLogs") result = await cleanup.systemLogs(retentionDays);
  else {
    const before = cutoff(item.key);
    const deleted = await item.model().deleteMany({ [item.field]: { $lt: before } });
    result = { deleted: deleted.deletedCount || 0, before };
  }

  require("./eventBus")
    .emit("retention.cleaned", { key: item.key, days: retentionDays, result }, { source: "retention" })
    .catch(() => {});
  return { key: item.key, days: retentionDays, ...result };
}

async function runByTask(task) {
  const key = LEGACY_TASK_MAP[String(task || "")];
  if (!key) throw new AppError(400, "errors.validation");
  return run(key);
}

async function runCore() {
  const result = {};
  for (const key of CORE_KEYS) result[key] = await run(key);
  return result;
}

async function runAll() {
  const result = {};
  for (const key of Object.keys(DEFINITIONS)) result[key] = await run(key);
  return result;
}

module.exports = {
  DEFINITIONS,
  LEGACY_TASK_MAP,
  CORE_KEYS,
  init,
  list,
  days,
  cutoff,
  save,
  setDaysByTask,
  syncCronMirrors,
  estimate,
  run,
  runByTask,
  runCore,
  runAll,
  normalizeDays
};
