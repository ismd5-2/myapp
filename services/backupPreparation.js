"use strict";
const { setTimeout: wait } = require("node:timers/promises");
const SystemTask = require("../models/SystemTask");
const AppError = require("./appError");
const operationLock = require("./operationLock");
const control = require("./backupControl");
const tasks = require("./systemTasks");
const verification = require("./backupVerification");
const audit = require("./audit");
const logger = require("./logger");
const { safeBackupId } = require("./backupFormat");

const KIND = "backup_prepare";
const STAGES = ["backup_prepare_check", "backup_verifying", "backup_prepare_reused", "backup_prepare_preview"];

async function verify(id, task) {
  const deadline = Date.now() + 30 * 60 * 1000;
  for (;;) {
    task.assertLease();
    try {
      return await verification.verify(id, { reuse: true });
    } catch (error) {
      if (error.code !== "operation_lock_busy" || Date.now() >= deadline) throw error;
      const lock = await operationLock.active();
      if (lock && lock.kind !== "verify") throw error;
      await wait(2000, undefined, { signal: task.signal });
    }
  }
}

async function prepare(task, id) {
  try {
    await task.update({ stage: "backup_prepare_check" });
    const receipt = await control.verification(id);
    if (receipt?.result?.success) {
      await task.update({ stage: "backup_prepare_reused" });
    } else {
      await task.update({ stage: "backup_verifying" });
      await verify(id, task);
    }
    await task.update({ stage: "backup_prepare_preview" });
    await task.success();
  } catch (error) {
    const failure = new Error(error instanceof AppError ? error.i18nKey : "admin.backup_prepare_failed");
    failure.code = error.code === "operation_lock_busy" ? error.code : "backup_prepare_failed";
    await task.fail(failure);
  }
}

async function start(req) {
  const id = req.params.id;
  if (!safeBackupId(id)) throw new AppError(400, "errors.validation");
  const selected = control.explicitSelection(req.body);
  if (selected.partial) throw new AppError(400, "errors.validation");
  const componentKey = selected.components?.join(",") || "";
  const query = {
    kind: KIND,
    actor: req.user._id,
    status: "running",
    leaseUntil: { $gt: new Date() },
    "metadata.backupId": id,
    "metadata.scope": selected.scope,
    "metadata.componentKey": componentKey
  };
  const enqueue = () =>
    operationLock.run(
      KIND,
      async () => {
        const existing = await SystemTask.findOne(query).select("_id").lean();
        if (existing) return { id: String(existing._id) };
        await audit.record(req, { action: "backup.prepare", resource: "backup", target: id });
        const task = await tasks.start({
          kind: KIND,
          title: "Prepare restore " + id,
          actor: req.user._id,
          metadata: { backupId: id, scope: selected.scope, componentKey }
        });
        void prepare(task, id).catch(error => logger.error("backup.prepare_tracking_failed", { error }));
        return { id: task.id };
      },
      { key: "backup-prepare-admission" }
    );
  for (let attempt = 0; ; attempt++) {
    try {
      return await enqueue();
    } catch (error) {
      if (error.code !== "operation_lock_busy" || attempt === 10) throw error;
      await wait(250);
    }
  }
}

async function status(req) {
  const { id, taskId } = req.params;
  if (!safeBackupId(id) || !/^[a-f0-9]{24}$/.test(taskId)) throw new AppError(404, "errors.not_found");
  const task = await SystemTask.findOne({
    _id: taskId,
    kind: KIND,
    actor: req.user._id,
    "metadata.backupId": id,
    deletedAt: null
  }).lean();
  if (!task) throw new AppError(404, "errors.not_found");
  const result = {
    id: taskId,
    status: task.status,
    stage: task.stage,
    isTerminal: task.isTerminal,
    retryAllowed:
      task.status === "unknown" &&
      task.errorCode === "worker_lease_expired" &&
      task.stale === true &&
      task.leaseUntil == null,
    errorKey: task.status === "failed" ? task.errorMessage : "",
    errorCode: task.errorCode
  };
  const events = await require("../models/TaskEvent")
    .find({ taskId, stage: { $in: STAGES } })
    .sort({ seq: 1 })
    .select("stage occurredAt")
    .lean();
  result.events = events.map(({ stage, occurredAt }) => ({ stage, at: occurredAt }));
  if (task.status === "success" && req.query.preview === "true") {
    const plan = await control.plan(
      id,
      task.metadata.scope,
      task.metadata.componentKey ? task.metadata.componentKey.split(",") : null,
      { includeImpact: true }
    );
    result.plan = control.prepareApproval(plan, req.user._id, task);
  }
  return result;
}

module.exports = { start, status };
