/**
 * Bộ lập lịch: nạp cron job từ DB, chạy đúng giờ, ghi lại kết quả từng lần chạy.
 */
const crypto = require("crypto");
const CronJob = require("../models/CronJob");
const CronRun = require("../models/CronRun");
const backup = require("./backup");
const http = require("./cronHttp");
const tmproxy = require("./tmproxy");
const schedule = require("./cronSchedule");
const recoverySchedule = require("./recoverySchedule");
const logger = require("./logger");
const systemTasks = require("./systemTasks");
const liveChecks = require("./tasks/liveChecks");
const retention = require("./retention");
let timer = null;
let ticking = false;
let stopping = false;
const OWNER = crypto.randomUUID();
const LEASE_MS = 120_000;
const HEARTBEAT_MS = 20_000;
const running = new Map();
function notify(jobId) {
  systemTasks.notify().catch(() => {});
  require("./realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(jobId || "") });
}

function expiredLease(now = new Date()) {
  return {
    lastStatus: "running",
    $or: [
      { leaseExpiresAt: { $lte: now } },
      { leaseExpiresAt: null, $or: [{ updatedAt: { $lte: new Date(now.getTime() - LEASE_MS) } }, { updatedAt: null }] }
    ]
  };
}

async function recoverExpired() {
  const now = new Date();
  const jobs = await CronJob.find(expiredLease(now)).limit(100).lean();
  for (const job of jobs) {
    const recovered = await CronJob.findOneAndUpdate(
      { _id: job._id, runId: job.runId ?? null, ...expiredLease(now) },
      {
        $set: {
          lastStatus: "failed",
          lastMessage: "Interrupted run: lease expired",
          lastRunAt: now,
          nextRunAt: recoverySchedule.next(job, now, true),
          ...recoverySchedule.result(job, true),
          runId: null,
          runOwner: "",
          leaseExpiresAt: null,
          runStartedAt: null
        }
      }
    );
    if (!recovered) continue;
    await CronRun.findOneAndUpdate(
      job.runId ? { runId: job.runId } : { _id: new (require("mongoose").Types.ObjectId)() },
      {
        $set: {
          job: job._id,
          jobName: job.name,
          task: job.task,
          status: "interrupted",
          message: "Interrupted run: lease expired",
          startedAt: job.runStartedAt || job.updatedAt || now,
          finishedAt: now,
          durationMs: Math.max(0, now - (job.runStartedAt || job.updatedAt || now))
        },
        $unset: { taskCenterProgress: "" }
      },
      { upsert: true }
    );
    notify(job._id);
    logger.warn("cron.run_recovered", { jobId: String(job._id) });
  }
  const orphaned = await CronRun.find({ status: "running", startedAt: { $lt: new Date(now.getTime() - LEASE_MS) } })
    .limit(100)
    .lean();
  for (const run of orphaned) {
    const job = await CronJob.findById(run.job).select("runId leaseExpiresAt lastStatus").lean();
    if (job?.runId === run.runId && job.lastStatus === "running" && job.leaseExpiresAt > now) continue;
    await CronRun.updateOne(
      { _id: run._id, status: "running" },
      {
        $set: {
          status: "interrupted",
          finishedAt: now,
          message: "Completion evidence unavailable; inspect linked system task"
        },
        $unset: { taskCenterProgress: "" }
      }
    );
    if (run.trigger === "scheduled") liveChecks.notify("live_cron_finished");
  }
}

function execute(job, { scheduled = false, request, onStarted } = {}) {
  if (stopping || running.size >= 4) return Promise.resolve(null);
  const execution = withCapacity(job, scheduled, request, onStarted);
  running.set(execution, String(job._id));
  execution.then(
    () => running.delete(execution),
    () => running.delete(execution)
  );
  return execution;
}

async function withCapacity(job, scheduled, request, onStarted) {
  for (let slot = 0; slot < 4; slot++) {
    let acquired = false;
    try {
      return await require("./operationLock").run(
        "cron-capacity",
        async capacity => {
          acquired = true;
          return runJob(job, scheduled, request, onStarted, capacity.assert);
        },
        { key: "cron:capacity:" + slot }
      );
    } catch (error) {
      if (!acquired && error.statusCode === 409) continue;
      throw error;
    }
  }
  return null;
}
function enqueue(job, { request } = {}) {
  return new Promise((resolve, reject) => {
    let started = false;
    execute(job, {
      request,
      onStarted: info => {
        started = true;
        resolve(info);
      }
    })
      .then(result => {
        if (!started) reject(new (require("./appError"))(409, "errors.validation"));
      })
      .catch(error => {
        if (!started) reject(error);
        else logger.error("cron.background_failed", { jobId: String(job._id), error });
      });
  });
}
function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
}
async function runJob(job, scheduled, request, onStarted, assertCapacity = () => {}) {
  await require("./recoveryDispatch").assertReleased();
  if (await require("./operationLock").active()) throw new (require("./appError"))(409, "admin.backup_busy");
  const now = new Date();
  const runId = crypto.randomUUID();
  const locked = await CronJob.findOneAndUpdate(
    {
      _id: job._id,
      archivedAt: null,
      _trash: { $exists: false },
      ...(scheduled ? { enabled: true, nextRunAt: { $lte: now } } : {}),
      $or: [{ lastStatus: { $ne: "running" } }, expiredLease(now)]
    },
    {
      $set: {
        lastStatus: "running",
        lastMessage: "",
        runId,
        runOwner: OWNER,
        runStartedAt: now,
        leaseExpiresAt: new Date(now.getTime() + LEASE_MS)
      }
    },
    { returnDocument: "after" }
  );
  if (!locked) return null;
  let leaseLost = false;
  const controller = new AbortController();
  let validUntil = now.getTime() + LEASE_MS;
  let renewing = false;
  const heartbeat = setInterval(async () => {
    if (renewing || leaseLost) return;
    renewing = true;
    try {
      assertCapacity();
      const now = new Date();
      const result = await CronJob.updateOne(
        { _id: locked._id, runId, runOwner: OWNER, lastStatus: "running", leaseExpiresAt: { $gt: now } },
        { $set: { leaseExpiresAt: new Date(now.getTime() + LEASE_MS) } }
      );
      if (result.matchedCount !== 1) {
        leaseLost = true;
        controller.abort();
      } else validUntil = now.getTime() + LEASE_MS;
    } catch (error) {
      leaseLost = true;
      controller.abort();
      logger.warn("cron.heartbeat_failed", { jobId: String(locked._id), error });
    } finally {
      renewing = false;
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();
  let taskHandle;
  let taskFinished = false;
  try {
    notify(locked._id);
    const started = Date.now();
    const startedAt = new Date(started);
    let response = "";
    const assertLease = () => {
      assertCapacity();
      if (leaseLost || Date.now() >= validUntil) throw new Error("cron_lease_lost");
      taskHandle?.assertLease();
    };
    const history = await CronRun.create({
      job: locked._id,
      runId,
      jobName: locked.name,
      task: locked.task,
      status: "running",
      trigger: scheduled ? "scheduled" : "manual",
      actor: request?.user?._id || null,
      startedAt,
      snapshot: { schedule: locked.schedule, cleanup: locked.cleanup, misfirePolicy: locked.misfirePolicy }
    });
    try {
      if (scheduled) liveChecks.notify("live_cron_started");
      else {
        taskHandle = await systemTasks.start({
          kind: "cron",
          title: locked.name,
          actor: request?.user?._id || null,
          metadata: { jobId: String(locked._id), runId, task: locked.task }
        });
        await CronRun.updateOne({ _id: history._id }, { $set: { systemTaskId: taskHandle.id } });
      }
      const displayedTask = taskHandle || liveChecks.scheduledRun(history._id);
      onStarted?.({ runId, taskId: displayedTask.id, jobId: String(locked._id), status: "running" });
      assertLease();
      if (locked.task === "disaster_recovery_drill") {
        const dr = require("./disasterRecovery");
        const source = require("./backupOffsite").settings().enabled ? "offsite" : "local";
        response = JSON.stringify(
          scheduled && locked.recoveryPolicy === "managed"
            ? await dr.automaticDrill(assertLease)
            : await dr.drill({ source, scheduled: true, assertLease })
        );
      } else if (locked.task === "backup_verify") {
        await displayedTask.update({ stage: "backup_verifying" });
        const latest = (await backup.list())[0];
        if (!latest) throw new Error("No backup available to verify");
        response = JSON.stringify(await require("./backupVerification").verify(latest.id));
      } else if (locked.task === "backup") {
        await displayedTask.update({ stage: "backup_exporting" });
        await backup.create({ cronJobId: String(locked._id), request }, { assert: assertLease });
        assertLease();
        await recoverySchedule
          .afterBackup(new Date())
          .catch(error => logger.warn("cron.drill_wakeup_failed", { error }));
        locked.lastHttpStatus = null;
      } else if (locked.task === "http") {
        const result = await http.runHttp(locked.request, { signal: controller.signal, scope: "cron" });
        locked.lastHttpStatus = result.statusCode;
        response = result.response || "";
      } else if (locked.task === "tmproxy") {
        await tmproxy.getNewProxy("random");
        locked.lastHttpStatus = null;
      } else if (
        ["backup_cleanup", "audit_cleanup", "analytics_cleanup", "email_cleanup", "system_log_cleanup"].includes(
          locked.task
        )
      ) {
        await displayedTask.update({ stage: "retention_running" });
        const result = await retention.runByTask(locked.task, {
          assert: assertLease,
          taskId: displayedTask.id,
          actor: request?.user?._id
        });
        locked.cleanup = locked.cleanup || {};
        locked.cleanup.retentionDays = result.days;
        locked.lastHttpStatus = null;
        response = JSON.stringify(result);
      } else if (locked.task === "retention_cleanup") {
        await displayedTask.update({ stage: "retention_running" });
        const result = await retention.runCore({
          assert: assertLease,
          report: progress => displayedTask.update(progress),
          taskId: displayedTask.id,
          actor: request?.user?._id
        });
        locked.lastHttpStatus = null;
        response = JSON.stringify(result);
      } else throw new Error("Unsupported cron task");
      locked.lastStatus = "success";
      locked.lastMessage =
        locked.task === "disaster_recovery_drill"
          ? "DR restore drill completed"
          : locked.task === "http"
            ? "HTTP " + locked.lastHttpStatus
            : locked.task === "tmproxy"
              ? "TMProxy refreshed"
              : locked.task === "backup_cleanup"
                ? "Old backups cleaned"
                : locked.task === "audit_cleanup"
                  ? "Old audit logs cleaned"
                  : locked.task === "analytics_cleanup"
                    ? "Old analytics logs cleaned"
                    : locked.task === "email_cleanup"
                      ? "Old email history cleaned"
                      : locked.task === "system_log_cleanup"
                        ? "Old system logs cleaned"
                        : locked.task === "retention_cleanup"
                          ? "Core retention data cleaned"
                          : "Completed";
    } catch (error) {
      locked.lastStatus = "failed";
      locked.lastHttpStatus = error.statusCode || null;
      locked.lastMessage = String(error.message || "Failed").slice(0, 500);
      response = String(error.responseBody || "").slice(0, 1048576);
      logger.error("cron.job_failed", { jobId: String(locked._id), task: locked.task, error: locked.lastMessage });
    }
    locked.lastDurationMs = Date.now() - started;
    locked.lastRunAt = new Date();
    const failed = locked.lastStatus === "failed";
    locked.nextRunAt = scheduled ? recoverySchedule.next(locked, locked.lastRunAt, failed) : locked.nextRunAt;
    if (scheduled && !locked.nextRunAt) locked.enabled = false;
    assertCapacity();
    if (leaseLost || Date.now() >= validUntil) {
      await taskHandle?.fail(new Error("cron_lease_lost"));
      return null;
    }
    const completed = await CronJob.findOneAndUpdate(
      { _id: locked._id, runId, runOwner: OWNER, lastStatus: "running", leaseExpiresAt: { $gt: new Date() } },
      {
        $set: {
          lastStatus: locked.lastStatus,
          lastMessage: locked.lastMessage,
          lastHttpStatus: locked.lastHttpStatus,
          lastDurationMs: locked.lastDurationMs,
          lastRunAt: locked.lastRunAt,
          nextRunAt: locked.nextRunAt,
          ...(scheduled ? recoverySchedule.result(locked, failed) : {}),
          ...(scheduled && !locked.nextRunAt ? { enabled: false } : {}),
          runId: null,
          runOwner: "",
          leaseExpiresAt: null,
          runStartedAt: null
        }
      },
      { returnDocument: "after" }
    );
    if (!completed) {
      await taskHandle?.fail(new Error("cron_lease_lost"));
      return null;
    }
    if (taskHandle) {
      if (locked.lastStatus === "success") await taskHandle.success();
      else await taskHandle.fail(new Error(locked.lastMessage));
      taskFinished = true;
    }
    notify(locked._id);
    try {
      await CronRun.updateOne(
        { _id: history._id, status: "running" },
        {
          $set: {
            job: locked._id,
            jobName: locked.name,
            task: locked.task,
            status: locked.lastStatus,
            message: locked.lastMessage,
            httpStatus: locked.lastHttpStatus,
            durationMs: locked.lastDurationMs,
            response: response.slice(0, 1048576),
            startedAt,
            finishedAt: locked.lastRunAt
          },
          $unset: { taskCenterProgress: "" }
        }
      );
      if (scheduled) liveChecks.notify("live_cron_finished");
      await require("./cronHistory").prune(locked._id);
    } catch (historyError) {
      logger.error("cron.history_failed", { jobId: String(locked._id), error: historyError.message });
    }
    return completed;
  } finally {
    clearInterval(heartbeat);
    if (taskHandle && !taskFinished) await taskHandle.fail(new Error("cron_interrupted")).catch(() => {});
  }
}

let nextRecoveryCheck = 0;
async function reconcileRecovery() {
  const remote = require("./backupOffsite").settings();
  const requested = ["1", "true", "yes", "on"].includes(String(process.env.DR_DRILL_ENABLED || "").toLowerCase());
  const enabled = Boolean(remote.enabled ? remote.bucket && remote.hasCredentials : requested);
  const { rpoHours } = require("./disasterRecovery").targets();
  const changes = await recoverySchedule.reconcile({ enabled, rpoHours });
  if (changes.length) logger.info("cron.recovery_schedule_updated", { changes, rpoHours, enabled });
}

async function tick() {
  if (ticking || stopping || require("./releaseCheckpoint").peerPaused()) return;
  ticking = true;
  try {
    if ((await require("./operationLock").active()) || (await require("./recoveryDispatch").held())) return;
    await recoverExpired();
    if (!stopping && Date.now() >= nextRecoveryCheck) {
      nextRecoveryCheck = Date.now() + 60000;
      require("./egress/monitor").schedule(logger);
      if (![...running.values()].includes("redis-cleanup") && running.size < 4) {
        const cleanup = require("./redisManager/cleanup")
          .tick()
          .catch(() => logger.error("redis_manager.cleanup_failed", { alert: true }))
          .finally(() => running.delete(cleanup));
        running.set(cleanup, "redis-cleanup");
      }
      await reconcileRecovery().catch(error => logger.warn("cron.recovery_schedule_failed", { error }));
    }
    if (stopping) return;
    const now = new Date();
    const jobs = await CronJob.find({
      enabled: true,
      archivedAt: null,
      _trash: { $exists: false },
      lastStatus: { $ne: "running" },
      $or: [{ nextRunAt: { $lte: now } }, { nextRunAt: null }]
    });

    for (const job of jobs) {
      if (stopping) break;
      if (!job.nextRunAt) {
        const nextRunAt = schedule.nextRun(job, now);
        await CronJob.updateOne(
          { _id: job._id, _trash: { $exists: false }, archivedAt: null, enabled: true, updatedAt: job.updatedAt },
          { $set: { nextRunAt, enabled: !!nextRunAt } }
        );
        continue;
      }

      if (job.misfirePolicy === "skip" && now - job.nextRunAt > 60000) {
        await CronJob.updateOne(
          { _id: job._id, _trash: { $exists: false }, lastStatus: { $ne: "running" }, nextRunAt: job.nextRunAt },
          { $set: { nextRunAt: schedule.nextRun(job, now) } }
        );
        notify(job._id);
        continue;
      }
      // Do not let one slow HTTP job block every other scheduled job.
      // execute() still acquires an atomic DB lock, so the same job cannot overlap itself.
      execute(job, { scheduled: true }).catch(error =>
        logger.error("cron.execute_failed", { jobId: String(job._id), task: job.task, error })
      );
    }
  } finally {
    ticking = false;
  }
}

async function init() {
  stopping = false;
  nextRecoveryCheck = 0;
  await CronJob.findOneAndUpdate(
    { name: "TMProxy refresh" },
    {
      $setOnInsert: {
        task: "tmproxy",
        enabled: false,
        schedule: { type: "interval", time: "03:00", timezone: "UTC", intervalMinutes: 60 }
      }
    },
    { upsert: true, returnDocument: "after" }
  );
  await CronJob.findOneAndUpdate(
    { task: "backup_cleanup" },
    {
      $setOnInsert: {
        name: "Cleanup old backups",
        task: "backup_cleanup",
        enabled: false,
        cleanup: { retentionDays: retention.days("backups") },
        schedule: { type: "daily", time: "03:30", timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
      }
    },
    { upsert: true, returnDocument: "after" }
  );
  await CronJob.findOneAndUpdate(
    { task: "audit_cleanup" },
    {
      $setOnInsert: {
        name: "Cleanup audit logs",
        task: "audit_cleanup",
        enabled: false,
        cleanup: { retentionDays: retention.days("audit") },
        schedule: { type: "daily", time: "03:40", timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
      }
    },
    { upsert: true, returnDocument: "after" }
  );
  await CronJob.findOneAndUpdate(
    { task: "analytics_cleanup" },
    {
      $setOnInsert: {
        name: "Cleanup analytics logs",
        task: "analytics_cleanup",
        enabled: false,
        cleanup: { retentionDays: retention.days("analytics") },
        schedule: { type: "daily", time: "03:50", timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
      }
    },
    { upsert: true, returnDocument: "after" }
  );
  for (const [task, name, time, retentionKey] of [
    ["email_cleanup", "Cleanup email history", "04:00", "emails"],
    ["system_log_cleanup", "Cleanup system logs", "04:10", "systemLogs"]
  ]) {
    await CronJob.findOneAndUpdate(
      { task },
      {
        $setOnInsert: {
          name,
          task,
          enabled: true,
          cleanup: { retentionDays: retention.days(retentionKey) },
          schedule: { type: "daily", time, timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
        }
      },
      { upsert: true, returnDocument: "after" }
    );
  }
  await CronJob.findOneAndUpdate(
    { task: "retention_cleanup" },
    {
      $setOnInsert: {
        name: "Cleanup core retention data",
        task: "retention_cleanup",
        enabled: true,
        schedule: { type: "daily", time: "04:20", timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
      }
    },
    { upsert: true, returnDocument: "after" }
  );
  if (!timer) {
    timer = setInterval(() => tick().catch(error => logger.error("cron.tick_failed", { error })), 1000);
    timer.unref?.();
  }
  await tick();
}
function pause() {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
}
async function stop({ timeoutMs = 5000 } = {}) {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = null;
  let deadline;
  try {
    await Promise.race([
      Promise.allSettled([...running.keys()]),
      new Promise(resolve => {
        deadline = setTimeout(resolve, Math.max(0, timeoutMs));
      })
    ]);
  } finally {
    clearTimeout(deadline);
  }
}
async function drain(excludeJobId) {
  if (!running.size) return;
  let deadline;
  try {
    await Promise.race([
      Promise.allSettled([...running].filter(([, id]) => id !== excludeJobId).map(([execution]) => execution)),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new (require("./appError"))(409, "admin.backup_busy")), 30000);
      })
    ]);
  } finally {
    clearTimeout(deadline);
  }
}
module.exports = {
  active: () => running.size,
  pause,
  drain,
  init,
  stop,
  tick,
  execute,
  enqueue,
  recoverExpired,
  nextRun: schedule.nextRun,
  validTime
};
