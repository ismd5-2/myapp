"use strict";

const CronJob = require("../models/CronJob");
const schedule = require("./cronSchedule");

const DRILL = "disaster_recovery_drill";
const MINUTE = 60000;
const names = { backup: "Automatic recovery backup", [DRILL]: "Automatic recovery drill" };

function interval(rpoHours) {
  // Leave half the objective for upload, verification, retries and scheduler delays.
  const minutes = Math.min(1440, Math.floor(rpoHours * 30));
  return schedule.normalizeSchedule({ type: "interval", intervalMinutes: minutes, timezone: "UTC" });
}

function legacy(job) {
  const s = job.schedule;
  if (!job.enabled || job.misfirePolicy === "skip" || s.expiresAt || s.monthDays?.length) return false;
  if (job.task === "backup")
    return (
      job.name === "Daily backup" &&
      s.type === "daily" &&
      s.time === "03:00" &&
      s.timezone === "UTC" &&
      !s.weekdays?.length &&
      s.intervalMinutes === 1440
    );
  return (
    job.task === DRILL &&
    job.name === "Weekly disaster recovery drill" &&
    s.type === "weekly" &&
    s.time === "04:30" &&
    s.timezone === "Asia/Ho_Chi_Minh" &&
    s.intervalMinutes === 10080 &&
    s.weekdays?.length === 1 &&
    s.weekdays[0] === 0
  );
}

function next(job, now, failed) {
  const normal = schedule.nextRun(job, now);
  if (!failed || job.recoveryPolicy !== "managed" || !normal) return normal;
  const retry = Math.min(60, 5 * 2 ** Math.min(job.recoveryFailures || 0, 4));
  return new Date(Math.min(normal.getTime(), now.getTime() + retry * MINUTE));
}

function result(job, failed) {
  if (job.recoveryPolicy !== "managed") return {};
  return { recoveryFailures: failed ? Math.min(5, (job.recoveryFailures || 0) + 1) : 0 };
}

// An explicit admin edit always wins, including an edit made while seeding.
async function reconcile({ enabled, rpoHours, now = new Date() }) {
  const rows = await CronJob.find({ task: { $in: ["backup", DRILL] } }).lean();
  const changes = [];
  for (const task of ["backup", DRILL]) {
    const existing = rows.filter(row => row.task === task);
    if (existing.length > 1) continue;
    const job = existing[0];
    if (job && (job.archivedAt || job._trash || job.lastStatus === "running" || job.recoveryPolicy === "manual"))
      continue;
    const managed = job?.recoveryPolicy === "managed";
    const waiting = job?.recoveryPolicy === "waiting";
    if (job && !(managed || waiting || legacy(job))) continue;
    if (job && !managed && !enabled) continue;
    if (managed && !job.enabled) continue;
    const plan = interval(rpoHours);
    if (managed && job.schedule.intervalSeconds === plan.intervalSeconds) continue;
    const active = enabled || managed;
    let nextRunAt = null;
    if (active) {
      // Let startup and the release readiness probes finish before heavy work.
      nextRunAt = new Date(now.getTime() + (task === DRILL ? 3 : 1) * MINUTE);
      if (task === "backup") {
        const [latest] = await require("./backup").list({ readOnly: true, includeSize: false });
        const created = Date.parse(latest?.createdAt);
        if (Number.isFinite(created) && created <= now.getTime())
          nextRunAt = new Date(Math.max(nextRunAt.getTime(), created + plan.intervalSeconds * 1000));
      }
    }
    const values = {
      name: names[task],
      task,
      enabled: active,
      schedule: plan,
      nextRunAt,
      recoveryPolicy: active ? "managed" : "waiting",
      recoveryFailures: 0
    };
    if (!job) {
      await CronJob.updateOne(
        { task },
        { $setOnInsert: { ...values, createdAt: now, updatedAt: now } },
        { upsert: true, timestamps: false, setDefaultsOnInsert: true }
      );
    } else {
      const changed = await CronJob.updateOne(
        {
          _id: job._id,
          updatedAt: job.updatedAt,
          archivedAt: null,
          _trash: { $exists: false },
          lastStatus: { $ne: "running" }
        },
        { $set: values }
      );
      if (!changed.matchedCount) continue;
    }
    changes.push(task);
  }
  return changes;
}

async function afterBackup(now) {
  const at = new Date(now.getTime() + MINUTE);
  await CronJob.updateOne(
    {
      task: DRILL,
      recoveryPolicy: "managed",
      enabled: true,
      archivedAt: null,
      _trash: { $exists: false },
      lastStatus: { $ne: "running" },
      $or: [{ nextRunAt: null }, { nextRunAt: { $gt: at } }]
    },
    { $set: { nextRunAt: at } }
  );
}

module.exports = { DRILL, interval, legacy, reconcile, afterBackup, next, result };
