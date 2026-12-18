"use strict";

const mongoose = require("mongoose");
const OperationLock = require("../../models/OperationLock");
const CronRun = require("../../models/CronRun");
const access = require("./access");
const redaction = require("./redaction");
const { normalizeProgress } = require("./stateMachine");
const lockKind = "task-center-update-check";
const liveCron = { trigger: "scheduled", systemTaskId: { $in: ["", null] }, status: "running" };
const cronFields = "jobName runId startedAt createdAt taskCenterProgress";

function notify(change) {
  require("../realtimeCluster")
    .publish("task-center-changed", { change })
    .catch(() => {});
  require("./index")
    .notifyAllLocal(change)
    .catch(() => {});
}

async function startUpdateCheck() {
  if (mongoose.connection.readyState !== 1) return () => {};
  const id = new mongoose.Types.ObjectId();
  const key = lockKind + ":" + id;
  try {
    await OperationLock.updateOne(
      { _id: key },
      { $set: { kind: lockKind, expiresAt: new Date(Date.now() + 35000) } },
      { upsert: true, maxTimeMS: 1000 }
    );
  } catch {
    return () => {};
  }
  notify("live_check_started");
  return async () => {
    try {
      await OperationLock.deleteOne({ _id: key, kind: lockKind }).maxTimeMS(1000);
    } finally {
      notify("live_check_finished");
    }
  };
}

function updateTask(row) {
  const id = row._id.slice(lockKind.length + 1);
  const startedAt = new mongoose.Types.ObjectId(id).getTimestamp();
  return {
    id,
    kind: "update.check",
    category: "update",
    title: "Kiểm tra cập nhật",
    source: "host",
    sourceNamespace: lockKind,
    status: "running",
    isTerminal: false,
    liveOnly: true,
    startedAt,
    createdAt: startedAt,
    capabilities: {}
  };
}

function cronTask(row) {
  const { stage, progress, progressCompleted, progressTotal, progressMode, progressUnit } =
    row.taskCenterProgress || {};
  return {
    id: String(row._id),
    kind: "cron.run",
    category: "application",
    title: redaction.safeText(row.jobName, 120),
    source: "cron",
    sourceNamespace: "cron-run",
    sourceId: row.runId,
    status: "running",
    isTerminal: false,
    liveOnly: true,
    startedAt: row.startedAt,
    createdAt: row.createdAt,
    stage,
    progress,
    progressCompleted,
    progressTotal,
    progressMode,
    progressUnit,
    capabilities: {}
  };
}

function scheduledRun(id) {
  return {
    id: String(id),
    async update(sample) {
      // Scheduled and manual Cron runs share the same flat worker reports.
      const { stage, progress = sample, progressUnit = sample.unit || "" } = sample;
      const fields = {};
      if (stage !== undefined) fields["taskCenterProgress.stage"] = redaction.safeText(stage, 120);
      if (progress != null) {
        const measurement = normalizeProgress(
          typeof progress === "number" ? { total: 100, percent: progress } : progress
        );
        fields["taskCenterProgress.progress"] = measurement.percent;
        fields["taskCenterProgress.progressCompleted"] = measurement.completed;
        fields["taskCenterProgress.progressTotal"] = measurement.total;
        fields["taskCenterProgress.progressMode"] = measurement.mode;
      }
      if (progressUnit !== undefined) fields["taskCenterProgress.progressUnit"] = redaction.safeText(progressUnit, 40);
      if (!Object.keys(fields).length) return;
      await CronRun.updateOne({ _id: id, status: "running" }, { $set: fields });
      notify("live_cron_progress");
    }
  };
}

async function list(user, limit) {
  const active = { kind: lockKind, expiresAt: { $gt: new Date() } };
  const [updates, cron] = await Promise.all([
    access.canReadCategory(user, "update", "update.check")
      ? OperationLock.find(active).sort({ _id: -1 }).limit(limit).lean()
      : [],
    access.canReadCategory(user, "application", "cron.run")
      ? CronRun.find(liveCron).select(cronFields).sort({ createdAt: -1, _id: -1 }).limit(limit).lean()
      : []
  ]);
  return [...updates.map(updateTask), ...cron.map(cronTask)]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, limit);
}

async function count(user) {
  const [updates, cron] = await Promise.all([
    access.canReadCategory(user, "update", "update.check")
      ? OperationLock.countDocuments({ kind: lockKind, expiresAt: { $gt: new Date() } })
      : 0,
    access.canReadCategory(user, "application", "cron.run") ? CronRun.countDocuments(liveCron) : 0
  ]);
  return updates + cron;
}

async function get(user, id) {
  if (!access.canRead(user)) return null;
  if (access.canReadCategory(user, "update", "update.check")) {
    const update = await OperationLock.findOne({
      _id: lockKind + ":" + id,
      kind: lockKind,
      expiresAt: { $gt: new Date() }
    }).lean();
    if (update) return updateTask(update);
  }
  if (!access.canReadCategory(user, "application", "cron.run")) return null;
  const cron = await CronRun.findOne({ ...liveCron, _id: id })
    .select(cronFields)
    .lean();
  return cron ? cronTask(cron) : null;
}

module.exports = { scheduledRun, startUpdateCheck, notify, list, count, get };
