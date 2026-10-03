/**
 * Bộ lập lịch: nạp cron job từ DB, chạy đúng giờ, ghi lại kết quả từng lần chạy.
 */
const CronJob = require("../models/CronJob");
const CronRun = require("../models/CronRun");
const backup = require("./backup");
const http = require("./cronHttp");
const tmproxy = require("./tmproxy");
const cleanup = require("./cleanup");
const schedule = require("./cronSchedule");
const logger = require("./logger");
const systemTasks = require("./systemTasks");
let timer = null;
let ticking = false;

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ""));
}
async function execute(job) {
  const locked = await CronJob.findOneAndUpdate(
    { _id: job._id, lastStatus: { $ne: "running" } },
    { $set: { lastStatus: "running", lastMessage: "" } },
    { new: true }
  );
  if (!locked) return null;
  systemTasks.notify().catch(() => {});
  const started = Date.now();
  const startedAt = new Date(started);
  let response = "";
  try {
    if (locked.task === "backup") {
      await backup.create();
      locked.lastHttpStatus = null;
    } else if (locked.task === "http") {
      const result = await http.runHttp(locked.request);
      locked.lastHttpStatus = result.statusCode;
      response = result.response || "";
    } else if (locked.task === "tmproxy") {
      await tmproxy.getNewProxy("random");
      locked.lastHttpStatus = null;
    } else if (locked.task === "backup_cleanup") {
      const result = await cleanup.backups(locked.cleanup?.retentionDays || 30);
      locked.lastHttpStatus = null;
      response = JSON.stringify(result);
    } else if (locked.task === "audit_cleanup") {
      const result = await cleanup.audit(locked.cleanup?.retentionDays || 90);
      locked.lastHttpStatus = null;
      response = JSON.stringify(result);
    } else if (locked.task === "analytics_cleanup") {
      const result = await cleanup.analytics(locked.cleanup?.retentionDays || 90);
      locked.lastHttpStatus = null;
      response = JSON.stringify(result);
    } else if (locked.task === "email_cleanup") {
      const result = await cleanup.emails(locked.cleanup?.retentionDays || 90);
      locked.lastHttpStatus = null;
      response = JSON.stringify(result);
    } else if (locked.task === "system_log_cleanup") {
      const result = await cleanup.systemLogs(locked.cleanup?.retentionDays || 90);
      locked.lastHttpStatus = null;
      response = JSON.stringify(result);
    } else throw new Error("Unsupported cron task");
    locked.lastStatus = "success";
    locked.lastMessage =
      locked.task === "http"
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
  await locked.save();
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
  return locked;
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = new Date();
    const jobs = await CronJob.find({
      enabled: true,
      lastStatus: { $ne: "running" },
      $or: [{ nextRunAt: { $lte: now } }, { nextRunAt: null }]
    });

    for (const job of jobs) {
      if (!job.nextRunAt) {
        job.nextRunAt = schedule.nextRun(job, now);
        if (!job.nextRunAt) job.enabled = false;
        await job.save();
        continue;
      }

      // Do not let one slow HTTP job block every other scheduled job.
      // execute() still acquires an atomic DB lock, so the same job cannot overlap itself.
      execute(job).catch(error =>
        logger.error("cron.execute_failed", { jobId: String(job._id), task: job.task, error })
      );
    }
  } finally {
    ticking = false;
  }
}

async function init() {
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
        cleanup: { retentionDays: 30 },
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
        cleanup: { retentionDays: 90 },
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
        cleanup: { retentionDays: 90 },
        schedule: { type: "daily", time: "03:50", timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
      }
    },
    { upsert: true, new: true }
  );
  for (const [task, name, time] of [
    ["email_cleanup", "Cleanup email history", "04:00"],
    ["system_log_cleanup", "Cleanup system logs", "04:10"]
  ]) {
    await CronJob.findOneAndUpdate(
      { task },
      {
        $setOnInsert: {
          name,
          task,
          enabled: true,
          cleanup: { retentionDays: 90 },
          schedule: { type: "daily", time, timezone: "Asia/Ho_Chi_Minh", intervalMinutes: 1440 }
        }
      },
      { upsert: true, new: true }
    );
  }
  if (!timer) {
    timer = setInterval(() => tick().catch(error => logger.error("cron.tick_failed", { error })), 1000);
    timer.unref?.();
  }
  await tick();
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}
module.exports = { init, stop, tick, execute, nextRun: schedule.nextRun, validTime };
