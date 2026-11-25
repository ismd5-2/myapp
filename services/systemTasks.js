/** Persistent background-task registry with event-driven Socket.IO updates for admins. */
const SystemTask = require("../models/SystemTask");
const CronJob = require("../models/CronJob");
require("../models/User");
const AppError = require("./appError");
const logger = require("./logger");

const lease = require("./asyncLease");
const live = new Map();
let recoveryTimer = null;
const watchers = new Set();
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const activeFilter = { _trash: { $exists: false } };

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
    requestId: value.requestId || "",
    kind: value.kind,
    title: value.title,
    status: value.status,
    progress: value.progress,
    message: value.message || "",
    workerId: value.workerId || "",
    leaseUntil: value.leaseUntil || null,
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
    SystemTask.find(activeFilter).sort({ _id: -1 }).limit(safeLimit).populate("actor", "name email").lean(),
    SystemTask.countDocuments({ ...activeFilter, status: "running" }),
    SystemTask.countDocuments({
      ...activeFilter,
      status: "failed",
      createdAt: { $gte: new Date(Date.now() - 86400000) }
    }),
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

/** Read-only cursor history; live summary remains a separate bounded Socket.IO snapshot. */
async function history({ cursor = null, limit = 10 } = {}) {
  const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Number(limit) || 10));
  const docs = await SystemTask.find({ ...activeFilter, ...(cursor ? { _id: { $lt: cursor } } : {}) })
    .sort({ _id: -1 })
    .limit(safeLimit + 1)
    .populate("actor", "name email")
    .lean();
  return {
    items: docs.slice(0, safeLimit).map(serialize),
    nextCursor: docs.length > safeLimit ? String(docs[safeLimit - 1]._id) : null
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

async function recoverExpired() {
  await require("./retentionExecution").recoverExpired();
  await require("./repairCenter").recoverExpired();
  await require("./nginxManager").recoverExpired();
  const result = await SystemTask.updateMany(
    { status: "running", ...lease.expired() },
    {
      $set: {
        status: "failed",
        progress: 100,
        message: "worker_lease_expired",
        finishedAt: new Date(),
        workerId: "",
        runToken: "",
        leaseUntil: null
      }
    }
  );
  if (result.modifiedCount) await publish();
}
async function init() {
  await recoverExpired();
  if (!recoveryTimer) {
    recoveryTimer = setInterval(
      () => recoverExpired().catch(error => logger.warn("system_tasks.recover_failed", { error })),
      20_000
    );
    recoveryTimer.unref?.();
  }
}
async function stop({ timeoutMs = 1000 } = {}) {
  clearInterval(recoveryTimer);
  recoveryTimer = null;
  let timeout;
  try {
    await Promise.race([
      Promise.allSettled([...live.values()].map(item => item.done)),
      new Promise(resolve => {
        timeout = setTimeout(resolve, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
  await Promise.allSettled([...live.values()].map(item => item.fail(new Error("worker_shutdown"))));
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
    requestId: require("./requestScope").correlation(),
    startedAt: new Date(),
    ...lease.identity()
  });
  const guard = lease.monitor(SystemTask, doc, { onLost: () => finish().catch(() => {}) });
  let resolveDone;
  const done = new Promise(resolve => {
    resolveDone = resolve;
  });
  const finish = async () => {
    await guard.close();
    live.delete(String(doc._id));
    resolveDone();
  };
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
  const handle = {
    id: String(doc._id),
    signal: guard.signal,
    assertLease: guard.assert,
    async update(progress, message = "") {
      guard.assert();
      const percent = Math.min(99, Math.max(1, Number(progress) || 1));
      const result = await SystemTask.updateOne(guard.filter(), {
        $set: { progress: percent, message: String(message || "").slice(0, 500) }
      });
      if (result.matchedCount !== 1) {
        guard.abort();
        throw new Error("async_lease_lost");
      }
      await publish();
    },
    async success(message = "completed", metadataPatch = {}) {
      try {
        guard.assert();
        const result = await SystemTask.updateOne(guard.filter(), {
          $set: {
            status: "success",
            progress: 100,
            message: String(message).slice(0, 500),
            finishedAt: new Date(),
            metadata: { ...safeMetadata(doc.metadata), ...safeMetadata(metadataPatch) },
            workerId: "",
            runToken: "",
            leaseUntil: null
          }
        });
        if (result.matchedCount !== 1) throw new Error("async_lease_lost");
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
      } finally {
        await finish();
      }
    },
    async fail(error) {
      const message = String(error?.message || error || "failed").slice(0, 500);
      const result = await SystemTask.updateOne(guard.filter(), {
        $set: {
          status: "failed",
          progress: 100,
          message,
          finishedAt: new Date(),
          workerId: "",
          runToken: "",
          leaseUntil: null
        }
      });
      guard.abort(message);
      await finish();
      if (!result.matchedCount) return;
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
  live.set(String(doc._id), { done, fail: handle.fail });
  return handle;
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

async function discardFailed(req, id) {
  if (!require("./adminPermissions").can(req.user, "trash.write")) throw new AppError(403, "errors.forbidden");
  return require("./trash").discard(
    "core.system-tasks",
    { _id: new (require("mongoose").Types.ObjectId)(String(id)), status: "failed", finishedAt: { $ne: null } },
    req
  );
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
  stop,
  recoverExpired,
  snapshot,
  history,
  discardFailed,
  start,
  run,
  subscribe,
  unsubscribe,
  notify: publish,
  notifyLocal: () => publish({ distributed: false }),
  serialize,
  safeMetadata
};
