/** Persistent background-task registry with event-driven Socket.IO updates for admins. */
const SystemTask = require("../models/SystemTask");
const CronJob = require("../models/CronJob");
require("../models/User");
const AppError = require("./appError");
const logger = require("./logger");

const watchers = new Set();
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function safeMetadata(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const output = {};
  for (const [key, value] of Object.entries(input)) {
    if (!/^[a-zA-Z0-9_.-]{1,60}$/.test(key)) continue;
    if (value == null || typeof value === "boolean" || typeof value === "number") output[key] = value;
    else if (typeof value === "string") output[key] = value.slice(0, 240);
  }
  return output;
}

function serialize(doc) {
  const value = doc?.toObject ? doc.toObject() : doc;
  if (!value) return null;
  return {
    id: String(value._id),
    kind: value.kind,
    title: value.title,
    status: value.status,
    progress: value.progress,
    message: value.message || "",
    actor: value.actor
      ? {
          id: String(value.actor._id || value.actor),
          name: value.actor.name || "",
          email: value.actor.email || ""
        }
      : null,
    metadata: safeMetadata(value.metadata),
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt
  };
}

async function snapshot(limit = DEFAULT_LIMIT) {
  const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || DEFAULT_LIMIT));
  const [items, running, failed, cronRunning, cronEnabled, analytics] = await Promise.all([
    SystemTask.find({}).sort({ _id: -1 }).limit(safeLimit).populate("actor", "name email").lean(),
    SystemTask.countDocuments({ status: "running" }),
    SystemTask.countDocuments({ status: "failed", createdAt: { $gte: new Date(Date.now() - 86400000) } }),
    CronJob.countDocuments({ lastStatus: "running" }),
    CronJob.countDocuments({ enabled: true }),
    Promise.resolve(require("./analyticsWriter").stats())
  ]);
  return {
    checkedAt: new Date().toISOString(),
    summary: {
      running,
      failed24h: failed,
      cronRunning,
      cronEnabled,
      analyticsActive: analytics.active,
      analyticsPending: analytics.pending
    },
    items: items.map(serialize)
  };
}

async function publish({ distributed = true } = {}) {
  if (distributed)
    require("./realtimeCluster")
      .publish("system-tasks-changed", {})
      .catch(error => logger.warn("system_tasks.cluster_publish_failed", { error }));
  if (!watchers.size) return;
  let data;
  try {
    data = await snapshot();
  } catch (error) {
    logger.error("system_tasks.snapshot_failed", { error });
    return;
  }
  for (const socket of watchers) {
    if (
      socket.connected &&
      require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read")
    )
      socket.emit("system:tasks", data);
  }
}

async function init() {
  const now = new Date();
  await SystemTask.updateMany(
    { status: "running" },
    {
      $set: {
        status: "failed",
        progress: 100,
        message: "interrupted_by_restart",
        finishedAt: now
      }
    }
  );
}

async function start({ kind, title, actor = null, metadata = {} }) {
  const safeKind = String(kind || "")
    .trim()
    .slice(0, 60);
  const safeTitle = String(title || "")
    .trim()
    .slice(0, 180);
  if (!safeKind || !safeTitle) throw new AppError(400, "errors.validation");
  const doc = await SystemTask.create({
    kind: safeKind,
    title: safeTitle,
    status: "running",
    progress: 1,
    actor: actor || null,
    metadata: safeMetadata(metadata),
    startedAt: new Date()
  });
  await publish();
  require("./eventBus")
    .emit(
      "system_task.started",
      { id: String(doc._id), kind: doc.kind, status: doc.status },
      {
        source: "system-tasks",
        actor: doc.actor,
        resource: { type: "system-task", id: String(doc._id) },
        webhooks: false
      }
    )
    .catch(() => {});
  return {
    id: String(doc._id),
    async update(progress, message = "") {
      const percent = Math.min(99, Math.max(1, Number(progress) || 1));
      await SystemTask.updateOne(
        { _id: doc._id, status: "running" },
        { $set: { progress: percent, message: String(message || "").slice(0, 500) } }
      );
      await publish();
    },
    async success(message = "completed", metadataPatch = {}) {
      await SystemTask.updateOne(
        { _id: doc._id },
        {
          $set: {
            kind: doc.kind,
            title: doc.title,
            actor: doc.actor,
            startedAt: doc.startedAt,
            status: "success",
            progress: 100,
            message: String(message || "completed").slice(0, 500),
            finishedAt: new Date(),
            metadata: { ...safeMetadata(doc.metadata), ...safeMetadata(metadataPatch) }
          }
        },
        { upsert: true }
      );
      await publish();
      require("./eventBus")
        .emit(
          "system_task.completed",
          { id: String(doc._id), kind: doc.kind, status: "success" },
          {
            source: "system-tasks",
            actor: doc.actor,
            resource: { type: "system-task", id: String(doc._id) },
            webhooks: false
          }
        )
        .catch(() => {});
    },
    async fail(error) {
      const message = String(error?.message || error || "failed").slice(0, 500);
      await SystemTask.updateOne(
        { _id: doc._id, status: "running" },
        { $set: { status: "failed", progress: 100, message, finishedAt: new Date() } }
      );
      await publish();
      require("./eventBus")
        .emit(
          "system_task.failed",
          { id: String(doc._id), kind: doc.kind, status: "failed" },
          {
            source: "system-tasks",
            actor: doc.actor,
            resource: { type: "system-task", id: String(doc._id) },
            webhooks: false
          }
        )
        .catch(() => {});
    }
  };
}

async function run(info, work) {
  const task = await start(info);
  try {
    const result = await work(task);
    await task.success("completed");
    return result;
  } catch (error) {
    await task.fail(error).catch(() => {});
    throw error;
  }
}

async function subscribe(socket) {
  if (
    !require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read") ||
    !socket.data.userId
  )
    throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  return snapshot();
}

function unsubscribe(socket) {
  watchers.delete(socket);
}

module.exports = {
  init,
  snapshot,
  start,
  run,
  subscribe,
  unsubscribe,
  notify: publish,
  notifyLocal: () => publish({ distributed: false }),
  serialize,
  safeMetadata
};
