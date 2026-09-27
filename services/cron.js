const CronJob = require("../models/CronJob");
const backup = require("./backup");
const logger = require("./logger");
let timer = null;
let ticking = false;

function validTime(value) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || "")); }
function nextRun(job, from = new Date()) {
  if (job.schedule.type === "interval") {
    const minutes = Math.max(1, Number(job.schedule.intervalMinutes) || 1);
    return new Date(from.getTime() + minutes * 60000);
  }
  const time = validTime(job.schedule.time) ? job.schedule.time : "03:00";
  const [h, m] = time.split(":").map(Number);
  const next = new Date(from); next.setHours(h, m, 0, 0);
  if (next <= from) next.setDate(next.getDate() + 1);
  return next;
}

async function execute(job) {
  const locked = await CronJob.findOneAndUpdate(
    { _id: job._id, lastStatus: { $ne: "running" } },
    { $set: { lastStatus: "running", lastMessage: "" } },
    { new: true }
  );
  if (!locked) return null;
  try {
    if (locked.task === "backup") await backup.create();
    locked.lastStatus = "success";
    locked.lastMessage = "Completed";
  } catch (error) {
    locked.lastStatus = "failed";
    locked.lastMessage = String(error.message || "Failed").slice(0, 500);
    logger.error("cron.job_failed", { jobId: String(locked._id), task: locked.task, error });
  }
  locked.lastRunAt = new Date();
  locked.nextRunAt = nextRun(locked, locked.lastRunAt);
  await locked.save();
  return locked;
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = new Date();
    const jobs = await CronJob.find({ enabled: true, $or: [{ nextRunAt: { $lte: now } }, { nextRunAt: null }] });
    for (const job of jobs) {
      if (!job.nextRunAt) { job.nextRunAt = nextRun(job, now); await job.save(); continue; }
      await execute(job);
    }
  } finally { ticking = false; }
}

async function init() {
  await CronJob.findOneAndUpdate(
    { name: "Daily backup" },
    { $setOnInsert: { task: "backup", enabled: false, schedule: { type: "daily", time: "03:00", intervalMinutes: 1440 } } },
    { upsert: true, new: true }
  );
  if (!timer) { timer = setInterval(() => tick().catch(error => logger.error("cron.tick_failed", { error })), 60000); timer.unref?.(); }
  await tick();
}
function stop() { if (timer) clearInterval(timer); timer = null; }
module.exports = { init, stop, tick, execute, nextRun, validTime };
