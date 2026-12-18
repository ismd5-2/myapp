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
const activeFilter = {
  _trash: { $exists: false },
  deletedAt: null,
  sourceNamespace: { $nin: require("./tasks/access").ownerNamespaces }
};

function safeMetadata(input) {
  return require("./tasks/redaction").sanitizeMetadata(input);
}

function serialize(doc) {
  const value = doc?.toObject ? doc.toObject() : doc;
  if (!value) return null;
  const redaction = require("./tasks/redaction");
  return {
    id: String(value._id),
    requestId: redaction.safeText(value.requestId || "", 100),
    kind: redaction.safeText(value.kind || "", 80),
    title: redaction.safeText(value.title || "", 180),
    status: redaction.safeText(value.status || "", 40),
    progress: value.progress != null && Number.isFinite(Number(value.progress)) ? Number(value.progress) : null,
    message: redaction.safeText(value.message || "", 500),
    workerId: redaction.safeText(value.workerId || "", 120),
    leaseUntil: value.leaseUntil || null,
    actor: value.actor
      ? {
          id: String(value.actor._id || value.actor),
          name: redaction.safeText(value.actor.name || "", 120),
          email: redaction.safeText(value.actor.email || "", 254)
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

async function publish({ distributed = true, taskId = null, change = "updated" } = {}) {
  if (distributed)
    require("./realtimeCluster")
      .publish("system-tasks-changed", { taskId: taskId ? String(taskId) : "", change })
      .catch(error => logger.warn("system_tasks.cluster_publish_failed", { error }));
  const taskCenter = require("./tasks");
  const notify = taskId
    ? taskCenter.notifyLocal?.(String(taskId), change)
    : taskCenter.notifyAllLocal?.("legacy_refresh");
  Promise.resolve(notify).catch(() => {});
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
  const localExpired = {
    $and: [
      lease.expired(),
      {
        $or: [
          { sourceNamespace: "system-task" },
          {
            sourceNamespace: { $in: ["", null] },
            sourceId: { $in: ["", null] },
            engine: { $in: ["", null] },
            workerId: { $ne: "docker-build-host" }
          }
        ]
      }
    ]
  };
  const expired = await SystemTask.find({
    _trash: { $exists: false },
    archivedAt: null,
    status: "running",
    ...localExpired
  })
    .select("_id status")
    .sort({ updatedAt: 1, _id: 1 })
    .limit(200)
    .lean();
  let modified = 0;
  for (const item of expired) {
    try {
      await require("./tasks").transition(item._id, "unknown", {
        isTerminal: false,
        stage: "lease-recovery",
        message: "Worker lease expired; native outcome requires verification",
        errorCode: "worker_lease_expired",
        errorMessage: "Worker lease expired; the native operation outcome is not yet verified.",
        progress: null,
        progressMode: "indeterminate",
        stale: true,
        clearLease: true,
        expectedFilter: { _trash: { $exists: false }, archivedAt: null, ...localExpired }
      });
      modified++;
    } catch (error) {
      if (error?.code !== "task_terminal_immutable" && error?.code !== "task_transition_contention")
        logger.warn("system_tasks.expired_reconcile_failed", {
          taskId: String(item._id),
          code: error?.code || "reconcile_failed"
        });
    }
  }
  if (modified) await publish();
  await require("./tasks/deletion")
    .finalize()
    .catch(error => logger.warn("system_tasks.deleted_cleanup_failed", { code: error?.code || "cleanup_failed" }));
  return { examined: expired.length, modified };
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

async function start({ kind, title, actor = null, metadata = {}, cancellable = false }) {
  const redaction = require("./tasks/redaction");
  const safeKind = redaction.safeText(kind || "", 60).trim();
  const safeTitle = redaction.safeText(title || "", 180).trim();
  if (!safeKind || !safeTitle) throw new AppError(400, "errors.validation");
  const taskId = new (require("mongoose").Types.ObjectId)();
  const taskKinds = require("./tasks/kinds");
  const taskCatalog = taskKinds.get(safeKind);
  const doc = await SystemTask.create({
    _id: taskId,
    kind: safeKind,
    category: taskKinds.categoryFor(safeKind),
    title: safeTitle,
    status: "running",
    isTerminal: false,
    outcome: "",
    source: safeKind === "cron" ? "cron" : actor ? "admin" : "system",
    sourceNamespace: "system-task",
    sourceId: String(taskId),
    riskLevel: taskCatalog?.riskLevel || "low",
    progress: null,
    progressMode: "indeterminate",
    actor: actor || null,
    ...(cancellable && { capabilities: { cooperativeCancel: true } }),
    metadata: safeMetadata(metadata),
    requestId: require("./requestScope").correlation(),
    startedAt: new Date(),
    heartbeatAt: new Date(),
    lastSeenAt: new Date(),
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
  let lastTimelineAt = 0;
  let lastTimelineMessage = "";
  let lastStage = "";
  await require("./tasks")
    .recordEvent(doc._id, {
      type: "task.started",
      sourceNamespace: "system-task",
      sourceEventId: "task.started:" + String(doc._id),
      nextStatus: "running",
      safeMessage: "Task started",
      actorRef: doc.actor ? String(doc.actor) : ""
    })
    .catch(error =>
      logger.warn("system_tasks.timeline_write_failed", {
        taskId: String(doc._id),
        code: error?.code || "timeline_write_failed"
      })
    );
  await publish({ taskId: doc._id, change: "created" });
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
    async checkCancellation() {
      guard.assert();
      if (cancellable && (await SystemTask.exists({ ...guard.filter(), cancelRequestedAt: { $ne: null } })))
        throw Object.assign(new Error("task_user_cancelled"), { code: "task_user_cancelled" });
      guard.assert();
    },
    async update(progress, message = "") {
      guard.assert();
      const redaction = require("./tasks/redaction");
      const sample = progress && typeof progress === "object" ? progress : { percent: progress };
      const percent = Number.isFinite(sample.percent) ? sample.percent : null;
      const counters = require("./tasks/stateMachine").normalizeProgress({
        completed: Number.isSafeInteger(sample.completed) && sample.completed >= 0 ? sample.completed : null,
        total: Number.isSafeInteger(sample.total) && sample.total >= 0 ? sample.total : null,
        percent,
        mode: sample.mode
      });
      const stage = redaction.safeText(sample.stage || "", 120);
      const safeMessage = redaction.safeText(message || "", 500);
      const unit = ["bytes", "files", "rows", "items", "devices", "jobs"].includes(sample.unit) ? sample.unit : "";
      const result = await SystemTask.updateOne(guard.filter(), {
        $set: {
          progress: counters.percent,
          progressMode: counters.mode,
          progressCompleted: counters.completed,
          progressTotal: counters.total,
          progressUnit: unit,
          ...(sample.metadata ? { metadata: { ...safeMetadata(doc.metadata), ...safeMetadata(sample.metadata) } } : {}),
          stage,
          message: safeMessage,
          heartbeatAt: new Date(),
          lastSeenAt: new Date()
        },
        $inc: { version: 1 }
      });
      if (result.matchedCount !== 1) {
        guard.abort();
        throw new Error("async_lease_lost");
      }
      if (
        stage !== lastStage ||
        (safeMessage && safeMessage !== lastTimelineMessage && Date.now() - lastTimelineAt >= 1500)
      ) {
        lastTimelineAt = Date.now();
        lastTimelineMessage = safeMessage;
        lastStage = stage;
        await require("./tasks")
          .recordEvent(doc._id, {
            type: "task.stage",
            level: "info",
            stage: stage || safeMessage,
            safeMessage: safeMessage || stage,
            metadataSafe: {
              progress: counters.percent,
              completed: counters.completed,
              total: counters.total,
              unit
            },
            sourceNamespace: "system-task"
          })
          .catch(error =>
            logger.warn("system_tasks.timeline_write_failed", {
              taskId: String(doc._id),
              code: error?.code || "timeline_write_failed"
            })
          );
      }
      await publish({ taskId: doc._id, change: "progress" });
    },
    async success(message = "completed", metadataPatch = {}, outcome = "success") {
      const status = ["partial_success", "cancelled"].includes(outcome) ? outcome : "success";
      try {
        guard.assert();
        const result = await SystemTask.updateOne(guard.filter(), {
          $set: {
            status,
            isTerminal: true,
            outcome: status,
            ...(status === "success" ? { progress: 100 } : { progressMode: "indeterminate" }),
            message: require("./tasks/redaction").safeText(message, 500),
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            lastSeenAt: new Date(),
            metadata: { ...safeMetadata(doc.metadata), ...safeMetadata(metadataPatch) },
            workerId: "",
            runToken: "",
            leaseUntil: null
          },
          $inc: { version: 1 }
        });
        if (result.matchedCount !== 1) throw new Error("async_lease_lost");
        await require("./tasks")
          .recordEvent(doc._id, {
            type: status === "success" ? "task.succeeded" : "task." + status,
            level: "info",
            previousStatus: "running",
            nextStatus: status,
            safeMessage: require("./tasks/redaction").safeText(message, 500),
            sourceNamespace: "system-task"
          })
          .catch(error =>
            logger.warn("system_tasks.timeline_write_failed", {
              taskId: String(doc._id),
              code: error?.code || "timeline_write_failed"
            })
          );
        await publish({ taskId: doc._id, change: "completed" });
        require("./eventBus")
          .emit(
            "system_task.completed",
            { id: String(doc._id), kind: doc.kind, status },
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
      const message = require("./tasks/redaction").safeText(error?.message || error || "failed", 500);
      const status = cancellable && error?.code === "task_user_cancelled" ? "cancelled" : "failed";
      const failure = status === "failed";
      let result;
      try {
        result = await SystemTask.updateOne(guard.filter(), {
          $set: {
            status,
            isTerminal: true,
            outcome: status,
            errorCode: !failure
              ? ""
              : /^[a-zA-Z0-9_.:-]{1,120}$/.test(String(error?.code || ""))
                ? String(error.code)
                : "operation_failed",
            errorMessage: failure ? message : "",
            progress: 100,
            progressMode: "indeterminate",
            message,
            finishedAt: new Date(),
            heartbeatAt: new Date(),
            lastSeenAt: new Date(),
            workerId: "",
            runToken: "",
            leaseUntil: null
          },
          $inc: { version: 1 }
        });
      } finally {
        guard.abort(message);
        await finish();
      }
      if (!result?.matchedCount) return;
      await require("./tasks")
        .recordEvent(doc._id, {
          type: "task." + status,
          level: failure ? "error" : "info",
          previousStatus: "running",
          nextStatus: status,
          safeMessage: message,
          sourceNamespace: "system-task",
          metadataSafe: { errorCode: String(error?.code || "operation_failed").slice(0, 120) }
        })
        .catch(timelineError =>
          logger.warn("system_tasks.timeline_write_failed", {
            taskId: String(doc._id),
            code: timelineError?.code || "timeline_write_failed"
          })
        );
      await publish({ taskId: doc._id, change: status });
      require("./eventBus")
        .emit(
          "system_task." + status,
          { id: String(doc._id), kind: doc.kind, status },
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
async function requestCancellation(taskId, kind) {
  const now = new Date();
  const row = await SystemTask.findOneAndUpdate(
    {
      _id: taskId,
      kind,
      sourceNamespace: "system-task",
      status: "running",
      deletedAt: null,
      archivedAt: null,
      cancelRequestedAt: null,
      _trash: { $exists: false },
      leaseUntil: { $gt: now },
      "capabilities.cooperativeCancel": true
    },
    { $set: { cancelRequestedAt: now }, $inc: { version: 1 } }
  ).lean();
  if (!row) throw new AppError(409, "frontend.task_center_v2.native_state_changed");
  await publish({ taskId: row._id, change: "progress" });
  return "requested";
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

async function observe(info, work) {
  const log = error =>
    logger.warn("system_tasks.tracking_failed", {
      kind: info.kind,
      code: String(error?.code || "operation_failed").slice(0, 80)
    });
  const task = SystemTask.db.readyState === 1 ? await start(info).catch(log) : null;
  try {
    const result = await work(progress => task?.update(progress).catch(log));
    await task?.success().catch(log);
    return result;
  } catch (error) {
    await task?.fail(error).catch(log);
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
  observe,
  requestCancellation,
  subscribe,
  unsubscribe,
  notify: publish,
  notifyLocal: () => publish({ distributed: false }),
  serialize,
  safeMetadata
};
