"use strict";
const SystemTask = require("../../models/SystemTask");
const AppError = require("../appError");
const state = require("./stateMachine");
const access = require("./access");
async function execute({ req, task, action }) {
  const verb = String(action || "");
  if (!task || !access.canReadTask(req.user, task)) throw new AppError(404, "errors.not_found");
  if (!access.canAct(req.user)) throw new AppError(403, "errors.forbidden");
  if (verb === "archive") {
    const current = await SystemTask.findById(String(task._id || task.id)).select("+_trash");
    if (!current || !access.canReadTask(req.user, current)) throw new AppError(404, "errors.not_found");
    if (
      current._trash ||
      current.archivedAt != null ||
      !state.isTerminal(current.status, current.isTerminal) ||
      current.status !== "failed" ||
      !current.finishedAt
    )
      throw Object.assign(new AppError(409, "errors.validation"), { code: "task_archive_not_eligible" });
    const permissions = require("../adminPermissions");
    if (!permissions.can(req.user, "system.write") || !permissions.can(req.user, "trash.write"))
      throw new AppError(403, "errors.forbidden");
    await require("../systemTasks").discardFailed(req, String(current._id));
    return { action: verb, status: "archived", nativeAction: false };
  }
  // Deliberately no generic retry/cancel/resume/rollback/deploy/restore/delete.
  throw Object.assign(new AppError(409, "errors.validation"), { code: "task_action_unsupported" });
}
async function archiveMany({ req, ids }) {
  if (!access.canAct(req.user)) throw new AppError(403, "errors.forbidden");
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) throw new AppError(400, "errors.validation");
  const results = [];
  for (const rawId of ids) {
    try {
      const task = await SystemTask.findById(rawId);
      if (!task || !access.canReadTask(req.user, task)) {
        results.push({ id: String(rawId), status: "not_available" });
        continue;
      }
      const result = await execute({ req, task, action: "archive" });
      results.push({ id: String(task._id), status: result.status });
    } catch (error) {
      results.push({ id: String(rawId), status: "failed", code: error.code || "task_action_failed" });
    }
  }
  return {
    results,
    succeeded: results.filter(item => item.status === "archived").length,
    failed: results.filter(item => item.status === "failed").length
  };
}
module.exports = { execute, archiveMany };
