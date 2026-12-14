"use strict";
const SystemTask = require("../../models/SystemTask");
const AppError = require("../appError");
const state = require("./stateMachine");
const access = require("./access");
function conflict(key = "github_task_action_conflict") {
  return Object.assign(new AppError(409, "frontend.task_center_v2." + key), { code: key });
}
async function githubAction(req, task, verb, writer) {
  if (!access.canActOnGithub(req.user)) throw new AppError(403, "errors.forbidden");
  if (verb === "failed_jobs" && (req.user.role !== "admin" || (process.env.CI_STUDIO_MODE || "operate") !== "operate"))
    throw new AppError(403, "errors.forbidden");
  const retrying = verb === "retry" || verb === "failed_jobs";
  const source = require("./adapters/githubActions").identity(task.sourceId);
  const runSha = task.metadata?.sha;
  if (!source || task.metadata?.repositoryId !== source.repositoryId || !/^[0-9a-f]{40}$/.test(runSha || ""))
    throw conflict();
  return require("../operationLock").run(
    "task-github-action",
    async guard => {
      const current = await SystemTask.findById(String(task._id || task.id))
        .select("+_trash")
        .lean();
      if (!current || !access.canReadTask(req.user, current)) throw new AppError(404, "errors.not_found");
      if (
        current._trash ||
        current.archivedAt != null ||
        current.sourceNamespace !== "github-actions" ||
        current.sourceId !== task.sourceId ||
        current.kind !== "github.workflow.run" ||
        current.metadata?.sha !== runSha ||
        (verb === "failed_jobs" && (current.status !== "failed" || !current.capabilities?.retry)) ||
        current.metadata?.repositoryId !== source.repositoryId ||
        (retrying
          ? !["failed", "cancelled"].includes(current.status) ||
            source.attempt >= 9999 ||
            current.githubRerunSuperseded ||
            (current.githubRerunWatchUntil && new Date(current.githubRerunWatchUntil).getTime() > Date.now())
          : current.status === "unknown") ||
        state.isTerminal(current.status, current.isTerminal) !== retrying
      )
        throw conflict();
      const assert = () => {
        writer.assertLease();
        guard.assert();
      };
      assert();
      const ci = require("../ciEconomy");
      const active = await ci.currentSource();
      if (active.repositoryId !== source.repositoryId) throw conflict();
      const action = verb === "cancel" ? "run_cancel" : verb === "failed_jobs" ? "run_rerun_failed" : "run_rerun";
      const recorded = await require("../audit").record(req, {
        action: "task_center.action_requested." + verb,
        resource: "system-task",
        target: String(current._id),
        metadata: { provider: "github", repositoryId: source.repositoryId, runId: source.id, attempt: source.attempt }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      const watched = retrying ? new Date(Date.now() + 15 * 60000) : null;
      assert();
      if (watched) {
        const saved = await SystemTask.updateOne(
          {
            _id: current._id,
            sourceId: current.sourceId,
            status: current.status,
            archivedAt: null,
            deletedAt: null,
            _trash: { $exists: false }
          },
          { $set: { githubRerunWatchUntil: watched } }
        );
        if (!saved.matchedCount) throw conflict();
      }
      try {
        assert();
        await ci.assertCurrent(active);
        assert();
        const result = await require("../systemUpdates").run(
          "github-center-action",
          JSON.stringify({ action, runId: source.id, runAttempt: source.attempt, runSha })
        );
        if (result?.accepted !== true || result.runId !== source.id) throw Error("github_action_invalid_response");
      } catch (error) {
        if (
          watched &&
          ["github_workflow_not_allowed", "github_request_invalid", "command_not_allowed"].includes(error.message)
        )
          await SystemTask.updateOne(
            { _id: current._id, githubRerunWatchUntil: watched },
            { $set: { githubRerunWatchUntil: null } }
          );
        if (["github_workflow_state_changed", "github_workflow_not_allowed"].includes(error.message)) throw conflict();
        if (error.message === "command_not_allowed") throw new AppError(503, "errors.service_unavailable");
        throw error;
      }
      return { action: verb, status: "requested", nativeAction: true };
    },
    {
      key: "task-github-action:" + source.repositoryId + ":" + source.id,
      busyMessage: "frontend.task_center_v2.github_task_action_conflict"
    }
  );
}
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
  if (
    (verb === "cancel" || verb === "retry" || verb === "failed_jobs") &&
    task.sourceNamespace === "github-actions" &&
    task.kind === "github.workflow.run"
  )
    return require("../backgroundWrites").run(writer => githubAction(req, task, verb, writer));
  const native = require("./nativeActions");
  if ((verb === "retry" || verb === "cancel") && native.adapter(task))
    return require("../backgroundWrites").run(writer => native.execute(req, task, verb, writer));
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
function deleteMany({ req, ids, filters, cursor, confirmation }) {
  if (!access.canDelete(req.user)) throw new AppError(403, "errors.forbidden");
  if (confirmation === "DELETE_FILTERED_TASK_RECORDS" && ids === undefined)
    return require("./deletion").removeFiltered(req, filters, cursor);
  if (
    confirmation !== "DELETE_TASK_RECORDS" ||
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 50 ||
    ids.some(id => typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id))
  )
    throw new AppError(400, "errors.validation");
  return require("./deletion").remove(req, [...new Set(ids.map(id => id.toLowerCase()))]);
}
module.exports = { execute, archiveMany, deleteMany };
