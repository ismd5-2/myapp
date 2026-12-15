/** Explicit administrator confirmation is the only path to execution. */
const Action = require("../models/AdminAssistantAction");
const { ids } = require("./adminAssistantCatalog");
const assistant = require("./adminAssistant");
const repair = require("./repairTools");
const updates = require("./systemUpdates");
const locks = require("./operationLock");
const audit = require("./audit");
const release = require("./releaseIdentity");
const realtime = require("./realtime");
const AppError = require("./appError");

function validId(value) {
  if (!/^[a-f0-9]{24}$/i.test(String(value || ""))) throw new AppError(404, "errors.not_found");
  return String(value);
}
async function find(req, value) {
  assistant.assertAdmin(req);
  const item = await Action.findOne({ _id: validId(value), owner: req.user._id }).lean();
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}
function publish(req) {
  // Invalidation only: all data is fetched through the strict role and owner gate.
  realtime.emitLocalUser(String(req.user._id), "admin:assistant:actions", {});
}
async function history(req) {
  assistant.assertAdmin(req);
  // A crashed worker is indeterminate, never eligible for automatic replay.
  await Action.updateMany(
    { owner: req.user._id, status: "running", startedAt: { $lt: new Date(Date.now() - 120000) } },
    { $set: { status: "unknown", finishedAt: new Date(), result: { code: "interrupted" } } }
  );
  return Action.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();
}
async function prepare(req, body = {}) {
  assistant.assertAdmin(req);
  if (!ids.includes(body.action)) throw new AppError(400, "errors.validation");
  const identity = release.current();
  let details;
  if (body.action === "restart_tts") {
    if (!/^[a-f0-9]{40}$/.test(identity.releaseSha || "")) throw new AppError(409, "admin_ai.release_changed");
    if (!(await updates.available())) throw new AppError(503, "errors.service_unavailable");
    const state = await updates.run("assistant-status");
    const container = state.operations?.restart_tts;
    if (
      !container?.available ||
      typeof container.target !== "string" ||
      typeof container.image !== "string" ||
      !/^[a-f0-9]{12}$/.test(container.containerId || "")
    )
      throw new AppError(409, "admin_ai.tts_unavailable");
    details = {
      target: container.target,
      containerId: container.containerId,
      image: container.image,
      state: container.state
    };
  } else details = await repair.preview(body.action);
  const item = await Action.create({
    owner: req.user._id,
    action: body.action,
    preview: assistant.safe({
      ...details,
      releaseSha: identity.releaseSha,
      scope: body.action === "restart_tts" ? "tts_container" : "current_app_cache",
      impact: body.action === "restart_tts" ? "tts_jobs_interrupted" : "runtime_cache_reload"
    }),
    expiresAt: new Date(Date.now() + 10 * 60000)
  });
  const entry = await audit.record(req, {
    action: "admin_ai.action_prepared",
    resource: "admin-assistant",
    target: item._id,
    metadata: { action: item.action, preview: item.preview }
  });
  if (!entry) {
    await Action.deleteOne({ _id: item._id });
    throw new AppError(503, "admin_ai.audit_unavailable");
  }
  publish(req);
  return item.toObject();
}
async function execute(req, value, body = {}) {
  const current = await find(req, value);
  if (body.confirmed !== true) throw new AppError(400, "admin_ai.confirm_required");
  if (["succeeded", "failed", "unknown"].includes(current.status)) return current;
  if (current.status !== "prepared") throw new AppError(409, "admin_ai.busy");
  if (new Date(current.expiresAt).getTime() <= Date.now()) throw new AppError(409, "admin_ai.preview_expired");
  if (current.preview.releaseSha !== release.current().releaseSha) throw new AppError(409, "admin_ai.release_changed");
  return locks.run(
    "admin-ai-action",
    async guard => {
      const item = await Action.findOneAndUpdate(
        { _id: current._id, owner: req.user._id, status: "prepared", expiresAt: { $gt: new Date() } },
        { $set: { status: "running", startedAt: new Date() } },
        { returnDocument: "after" }
      ).lean();
      if (!item) throw new AppError(409, "admin_ai.busy");
      let started = false,
        status = "failed",
        result;
      try {
        guard.assert();
        const entry = await audit.record(req, {
          action: "admin_ai.action_confirmed",
          resource: "admin-assistant",
          target: item._id,
          metadata: { action: item.action, preview: item.preview }
        });
        if (!entry) throw new AppError(503, "admin_ai.audit_unavailable");
        guard.assert();
        started = true;
        if (item.action === "restart_tts") {
          const host = await updates.run(
            "assistant-restart-tts " + item._id + " " + item.preview.releaseSha + " " + item.preview.containerId
          );
          status = ["succeeded", "failed", "unknown"].includes(host.status) ? host.status : "unknown";
          result = { status, code: host.code, target: item.preview.target, state: host.state, health: host.health };
        } else {
          result = await repair.run(item.action, { progress: async () => guard.assert() });
          status = "succeeded";
        }
        guard.assert();
      } catch (error) {
        status = started ? "unknown" : "failed";
        result = { code: started ? "outcome_unknown" : "not_started" };
      }
      await Action.updateOne(
        { _id: item._id, owner: req.user._id, status: "running" },
        { $set: { status, result: assistant.safe(result), finishedAt: new Date() } }
      );
      await audit.record(req, {
        action: "admin_ai.action_" + status,
        resource: "admin-assistant",
        target: item._id,
        metadata: { action: item.action, status, result: assistant.safe(result) }
      });
      publish(req);
      return find(req, item._id);
    },
    { key: "admin-ai-operations" }
  );
}
module.exports = { prepare, execute, history, find };
