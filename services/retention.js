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

async function save(key, value, { emit = true, expectedDays, expectedRevision, locked = false } = {}) {
  if (!locked)
    return require("./operationLock").run(
      "retention-policy",
      () => save(key, value, { emit, expectedDays, expectedRevision, locked: true }),
      { key: "retention:" + definition(key).key }
    );
  await config.refresh();
  if (expectedDays !== undefined && Number(expectedDays) !== days(key)) throw new AppError(409, "errors.validation");
  if (expectedRevision !== undefined && expectedRevision !== (await revision(key)))
    throw new AppError(409, "errors.validation");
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
  require("./realtime").emitLocalPermission("retention.read", "retention:changed", { key });
  return serialize(item);
}

async function setDaysByTask(task, value) {
  const key = LEGACY_TASK_MAP[String(task || "")];
  if (!key) return null;
  return save(key, value);
}

function journalFilter(field, before, now = new Date()) {
  return { [field]: { $lt: before }, $or: [{ evidenceHoldUntil: null }, { evidenceHoldUntil: { $lte: now } }] };
}

function collectionFilter(item, before = cutoff(item.key)) {
  if (["audit", "systemLogs", "securityDefense"].includes(item.key)) return journalFilter(item.field, before);
  if (item.key === "systemTasks")
    return {
      _trash: { $exists: false },
      status: { $in: ["success", "failed"] },
      finishedAt: { $lt: before, $ne: null }
    };
  if (item.key === "coreEvents") return { createdAt: { $lt: before }, webhookPending: { $ne: true } };
  if (item.key === "webhookDeliveries")
    return { status: { $in: ["delivered", "failed", "cancelled"] }, finishedAt: { $lt: before, $ne: null } };
  return { [item.field]: { $lt: before } };
}

async function collectionEstimate(item, before) {
  const Model = item.model();
  const filter = collectionFilter(item, before);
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
  const heldCount = ["audit", "systemLogs", "securityDefense"].includes(item.key)
    ? await Model.countDocuments({ [item.field]: { $lt: before }, evidenceHoldUntil: { $gt: new Date() } })
    : 0;
  return { candidateCount, estimatedBytes, heldCount };
}

async function analyticsEstimate(before = cutoff("analytics")) {
  const entries = [
    [require("../models/Visit"), { createdAt: { $lt: before } }],
    [require("../models/Session"), { lastActivity: { $lt: before } }],
    [require("../models/Visitor"), { lastSeen: { $lt: before } }],
    [require("../models/AnalyticsRecord"), { kind: { $in: ["gap", "notice", "csv", "node"] }, at: { $lt: before } }]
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

async function backupEstimate(at = cutoff("backups")) {
  const before = at.getTime();
  const { candidates: items, retained, replacement } = await backup.cleanupPlan({ before });
  let estimatedBytes = 0;
  for (const item of items) estimatedBytes += await directoryBytes(path.join(backup.BACKUP_ROOT, item.id));
  return { candidateCount: items.length, estimatedBytes, retained, replacement };
}

async function estimate(key, before = cutoff(key)) {
  const item = definition(key);
  if (item.kind === "trash") return require("./trash").estimate(before);
  if (item.kind === "files") return backupEstimate(before);
  if (item.kind === "analytics") return analyticsEstimate(before);
  return collectionEstimate(item, before);
}

async function revision(key) {
  const row = await require("../models/Config")
    .findOne({ key: configKey(key) })
    .select("updatedAt")
    .lean();
  const base = row?.updatedAt?.toISOString() || "default";
  return key === "trash" ? base + ":" + (await require("./trash").policyRevision()) : base;
}
async function serialize(item) {
  const state = await estimate(item.key);
  return {
    key: item.key,
    label: item.label,
    days: days(item.key),
    defaultDays: item.defaultDays,
    revision: await revision(item.key),
    lastCleanup: await require("../models/RetentionRun")
      .findOne({ key: item.key, status: { $ne: "preview" } })
      .sort({ _id: -1 })
      .select("status taskId result updatedAt")
      .lean(),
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
      archivedAt: null,
      task: { $in: [...Object.keys(LEGACY_TASK_MAP), "retention_cleanup"] }
    })
      .select("name task enabled schedule lastRunAt nextRunAt lastStatus")
      .lean()
  ]);
  const byTask = new Map(jobs.map(job => [job.task, job]));
  return items.map(item => {
    const job = byTask.get(item.cronTask);
    const schedulers = jobs
      .filter(job => job.task === item.cronTask)
      .map(job => ({
        id: String(job._id),
        name: job.name,
        enabled: job.enabled === true,
        schedule: job.schedule,
        lastRunAt: job.lastRunAt,
        nextRunAt: job.nextRunAt,
        lastStatus: job.lastStatus
      }));
    return {
      ...item,
      schedulers,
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

async function run(key, options = {}) {
  const item = definition(key);
  return require("./operationLock").run(
    "retention",
    async guard => {
      await config.refresh();
      const retentionDays = days(key);
      if (options.revision !== undefined && options.revision !== (await revision(key)))
        throw new AppError(409, "errors.validation");
      if (options.days !== undefined && options.days !== retentionDays) throw new AppError(409, "errors.validation");
      const before = options.before ? new Date(options.before) : new Date(Date.now() - retentionDays * DAY_MS);
      const assert = () => {
        guard.assert();
        options.assert?.();
      };
      const Evidence = require("../models/RetentionRun");
      const evidence = options.recordId
        ? { _id: options.recordId }
        : await Evidence.create({
            key,
            actor: options.actor || null,
            taskId: options.taskId || "",
            days: retentionDays,
            before,
            revision: await revision(key),
            status: "running"
          });
      let result;
      try {
        const work = () => require("./retentionExecution").clean(item, before, assert);
        result =
          item.key === "backups"
            ? await work()
            : await require("./operationLock").run("retention-data", async backupGuard => {
                const checked = () => {
                  backupGuard.assert();
                  assert();
                };
                return require("./retentionExecution").clean(item, before, checked);
              });
        await Evidence.updateOne(
          { _id: evidence._id },
          { $set: { status: result.remaining ? "partial" : "success", result } }
        );
      } catch (error) {
        await Evidence.updateOne(
          { _id: evidence._id },
          { $set: { status: "failed", result: { error: String(error.message).slice(0, 500) } } }
        ).catch(() => {});
        throw error;
      }
      require("./eventBus")
        .emit("retention.cleaned", { key, days: retentionDays, result }, { source: "retention" })
        .catch(() => {});
      require("./realtime").emitLocalPermission("retention.read", "retention:changed", { key });
      return { key, days: retentionDays, before, ...result };
    },
    { key: "retention:" + item.key }
  );
}
async function runByTask(task, options) {
  const key = LEGACY_TASK_MAP[String(task || "")];
  if (!key) throw new AppError(400, "errors.validation");
  return run(key, options);
}
async function runKeys(keys, options) {
  const result = {};
  for (const key of keys) {
    try {
      result[key] = await run(key, options);
    } catch (error) {
      result[key] = { error: String(error.message).slice(0, 500) };
    }
  }
  if (Object.values(result).some(value => value.error || value.remaining)) {
    const error = new Error("Retention cleanup incomplete");
    error.responseBody = JSON.stringify(result);
    throw error;
  }
  return result;
}
async function runCore(options = {}) {
  const result = await runKeys(CORE_KEYS, options);
  // Outside the core retention backup lease: each quarantine purge acquires its own lease.
  result.backupTrash = await require("./backupTrashRetention").run(options);
  result.mediaTrash = await require("./studioAssetRetention").run(options);
  result.studioSourceBundles = await require("./studioSnapshots").sweep();
  if (Object.values(result.backupTrash).some(row => row.failed) || result.mediaTrash.failed) {
    const error = new Error("Quarantine retention incomplete");
    error.responseBody = JSON.stringify(result);
    throw error;
  }
  return result;
}
async function runAll() {
  return runKeys(Object.keys(DEFINITIONS));
}

module.exports = {
  revision,
  collectionFilter,
  journalFilter,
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
