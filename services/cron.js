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
const logger = require("./logger");
const systemTasks = require("./systemTasks");
const retention = require("./retention");
let timer = null;
let ticking = false;
let stopping = false;
const OWNER = crypto.randomUUID();
const LEASE_MS = 120_000;
const HEARTBEAT_MS = 20_000;
const running = new Map();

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
      { _id: job._id, ...expiredLease(now) },
      {
        $set: {
          lastStatus: "failed",
          lastMessage: "Interrupted run: lease expired",
          lastRunAt: now,
          nextRunAt: now,
          runId: null,
          runOwner: "",
          leaseExpiresAt: null,
          runStartedAt: null
        }
      }
    );
    if (!recovered) continue;
    await CronRun.create({
      job: job._id,
      jobName: job.name,
      task: job.task,
      status: "failed",
      message: "Interrupted run: lease expired",
      startedAt: job.runStartedAt || job.updatedAt || now,
      finishedAt: now,
      durationMs: Math.max(0, now - (job.runStartedAt || job.updatedAt || now))
    });
    logger.warn("cron.run_recovered", { jobId: String(job._id) });
  }
}

function execute(job, { scheduled = false, request } = {}) {
  if (stopping) return Promise.resolve(null);
  const execution = runJob(job, scheduled, request);
  running.set(execution, String(job._id));
  execution.then(
    () => running.delete(execution),
    () => running.delete(execution)
  );
  return execution;
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
}
async function runJob(job, scheduled, request) {
  if (await require("./operationLock").active()) throw new (require("./appError"))(409, "admin.backup_busy");
  const now = new Date();
  const runId = crypto.randomUUID();
  const locked = await CronJob.findOneAndUpdate(
    {
      _id: job._id,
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
    { new: true }
  );
  if (!locked) return null;
  let leaseLost = false;
  let renewing = false;
  const heartbeat = setInterval(async () => {
    if (renewing || leaseLost) return;
    renewing = true;
    try {
      const now = new Date();
      const result = await CronJob.updateOne(
        { _id: locked._id, runId, runOwner: OWNER, lastStatus: "running", leaseExpiresAt: { $gt: now } },
        { $set: { leaseExpiresAt: new Date(now.getTime() + LEASE_MS) } }
      );
      if (result.modifiedCount !== 1) leaseLost = true;
    } catch (error) {
      logger.warn("cron.heartbeat_failed", { jobId: String(locked._id), error });
    } finally {
      renewing = false;
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();
  try {
    systemTasks.notify().catch(() => {});
    const started = Date.now();
    const startedAt = new Date(started);
    let response = "";
    try {
      if (locked.task === "disaster_recovery_drill") {
        const source = require("./backupOffsite").settings().enabled ? "offsite" : "local";
        response = JSON.stringify(await require("./disasterRecovery").drill({ source, scheduled: true }));
      } else if (locked.task === "backup_verify") {
        const latest = (await backup.list())[0];
        if (!latest) throw new Error("No backup available to verify");
        response = JSON.stringify(await require("./backupVerification").verify(latest.id));
      } else if (locked.task === "backup") {
        await backup.create({ cronJobId: String(locked._id), request });
        locked.lastHttpStatus = null;
      } else if (locked.task === "http") {
        const result = await http.runHttp(locked.request);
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
        const result = await retention.runByTask(locked.task);
        locked.cleanup = locked.cleanup || {};
        locked.cleanup.retentionDays = result.days;
        locked.lastHttpStatus = null;
        response = JSON.stringify(result);
      } else if (locked.task === "retention_cleanup") {
        const result = await retention.runCore();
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
    locked.nextRunAt = schedule.nextRun(locked, locked.lastRunAt);
    if (!locked.nextRunAt) locked.enabled = false;
    if (leaseLost) return null;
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
          ...(locked.nextRunAt ? {} : { enabled: false }),
          runId: null,
          runOwner: "",
          leaseExpiresAt: null,
          runStartedAt: null
        }
      },
      { new: true }
    );
    if (!completed) return null;
    systemTasks.notify().catch(() => {});
    try {
      await CronRun.create({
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
      });
      const stale = await CronRun.find({ job: locked._id }).sort({ createdAt: -1 }).skip(100).select("_id").lean();
      if (stale.length) await CronRun.deleteMany({ _id: { $in: stale.map(item => item._id) } });
    } catch (historyError) {
      logger.error("cron.history_failed", { jobId: String(locked._id), error: historyError.message });
    }
    return completed;
  } finally {
    clearInterval(heartbeat);
  }
}

async function tick() {
  if (ticking || stopping) return;
  ticking = true;
  try {
    if (await require("./operationLock").active()) return;
    await recoverExpired();
    if (stopping) return;
    const now = new Date();
    const jobs = await CronJob.find({
      enabled: true,
      lastStatus: { $ne: "running" },
      $or: [{ nextRunAt: { $lte: now } }, { nextRunAt: null }]
    });

    for (const job of jobs) {
      if (stopping) break;
      if (!job.nextRunAt) {
        job.nextRunAt = schedule.nextRun(job, now);
        if (!job.nextRunAt) job.enabled = false;
        await job.save();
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
  await CronJob.findOneAndUpdate(
    { name: "Daily backup" },
    {
      $setOnInsert: {
        task: "backup",
        enabled: false,
        schedule: { type: "daily", time: "03:00", timezone: "UTC", intervalMinutes: 1440 }
      }
    },
    { upsert: true, new: true }
  );
  const requestedDrill = ["1", "true", "yes", "on"].includes(String(process.env.DR_DRILL_ENABLED || "").toLowerCase());
  const drillEligible = requestedDrill
    ? await require("./disasterRecovery")
        .status()
        .then(report => report.operations.scheduledDrillEligible)
        .catch(() => false)
    : false;
  await CronJob.findOneAndUpdate(
    { task: "disaster_recovery_drill" },
    {
      $setOnInsert: {
        name: "Weekly disaster recovery drill",
        task: "disaster_recovery_drill",
        enabled: drillEligible,
        schedule: {
          type: "weekly",
          time: "04:30",
          timezone: "Asia/Ho_Chi_Minh",
          weekdays: [0],
          intervalMinutes: 10080
        }
      }
    },
    { upsert: true, new: true }
  );
  await CronJob.findOneAndUpdate(
    { name: "TMProxy refresh" },
    {
      $setOnInsert: {
        task: "tmproxy",
        enabled: false,
        schedule: { type: "interval", time: "03:00", timezone: "UTC", intervalMinutes: 60 }
      }
    },
    { upsert: true, new: true }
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
    { upsert: true, new: true }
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
    { upsert: true, new: true }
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
    { upsert: true, new: true }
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
      { upsert: true, new: true }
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
    { upsert: true, new: true }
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
  recoverExpired,
  nextRun: schedule.nextRun,
  validTime
};
