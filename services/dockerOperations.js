"use strict";
/** D3: host-policy gated, two-stage operations with durable receipts and explicit uncertainty. */
const Operation = require("../models/DockerOperation");
const permissions = require("./permissionEngine");
const updater = require("./systemUpdates");
const identity = require("./releaseIdentity");
const audit = require("./audit");
const locks = require("./operationLock");
const AppError = require("./appError");

const ACTIONS = new Set(["start", "stop", "restart"]);
const FULL_ID = /^[a-f0-9]{64}$/;
const OBJECT_ID = /^[a-f0-9]{24}$/;
const STATES = new Set(["succeeded", "failed", "unknown"]);
function publishOwner(owner) {
  // Only an owner-scoped invalidation event; detailed history stays behind authenticated HTTP.
  try {
    require("./realtime").emitLocalUser(String(owner), "system:docker-operation", {});
  } catch {}
}

function grant(req) {
  if (req.user?.role !== "admin" || !permissions.can(req.user, "docker.operate"))
    throw new AppError(403, "errors.forbidden");
}
function valid(id, action) {
  if (!FULL_ID.test(String(id || "")) || !ACTIONS.has(action)) throw new AppError(400, "errors.validation");
}
function validateId(id) {
  if (!OBJECT_ID.test(String(id || ""))) throw new AppError(404, "errors.not_found");
  return id;
}
async function owned(req, id) {
  grant(req);
  const item = await Operation.findOne({ _id: validateId(id), owner: req.user._id }).lean();
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}
async function history(req) {
  grant(req);
  const page = await require("./dockerHistoryPaging")(Operation, req, [
    "action",
    "status",
    "preview.name",
    "preview.host"
  ]);
  // A restart of this app can interrupt the SSH response. Resume read-only observation only.
  for (const item of Array.isArray(page) ? page : page.items || []) observe(item);
  return page;
}
async function prepare(req, input = {}) {
  grant(req);
  valid(input.containerId, input.action);
  const releaseSha = identity.current().releaseSha;
  if (!releaseSha) throw new AppError(409, "errors.service_unavailable");
  if (!(await updater.available())) throw new AppError(503, "errors.service_unavailable");
  const preview = await updater.run("docker-operation-preview " + input.containerId + " " + input.action);
  if (
    preview?.containerId !== input.containerId ||
    preview?.action !== input.action ||
    !preview?.host ||
    !preview?.name ||
    !preview?.checkedAt ||
    !preview?.impact
  )
    throw new AppError(409, "errors.validation");
  const doc = await Operation.create({
    owner: req.user._id,
    action: input.action,
    preview: {
      containerId: preview.containerId,
      host: String(preview.host).slice(0, 160),
      name: String(preview.name).slice(0, 200),
      project: String(preview.project || "").slice(0, 160),
      service: String(preview.service || "").slice(0, 160),
      state: String(preview.state || "unknown").slice(0, 30),
      impact: preview.impact,
      critical: preview.critical === true,
      checkedAt: preview.checkedAt
    },
    releaseSha,
    expiresAt: new Date(Date.now() + 5 * 60000)
  });
  const entry = await audit.record(req, {
    action: "docker.operation_prepared",
    resource: "docker",
    target: doc._id,
    metadata: { action: doc.action, ...doc.preview }
  });
  if (!entry) {
    await Operation.deleteOne({ _id: doc._id });
    throw new AppError(503, "errors.service_unavailable");
  }
  publishOwner(req.user._id);
  return doc.toObject();
}
async function execute(req, id, body = {}) {
  const before = await owned(req, id);
  if (body.confirmed !== true) throw new AppError(400, "errors.validation");
  if (STATES.has(before.status)) return before;
  if (before.status !== "prepared" || new Date(before.expiresAt) <= new Date())
    throw new AppError(409, "errors.validation");
  if (before.releaseSha !== identity.current().releaseSha) throw new AppError(409, "errors.service_unavailable");
  return locks.run(
    "docker-operation",
    async guard => {
      const item = await Operation.findOneAndUpdate(
        { _id: before._id, owner: req.user._id, status: "prepared", expiresAt: { $gt: new Date() } },
        { $set: { status: "running", startedAt: new Date() } },
        { returnDocument: "after" }
      ).lean();
      if (!item) throw new AppError(409, "errors.validation");
      let status = "failed";
      let result = { code: "not_started" };
      let attempted = false;
      try {
        guard.assert();
        const entry = await audit.record(req, {
          action: "docker.operation_confirmed",
          resource: "docker",
          target: item._id,
          metadata: { action: item.action, ...item.preview }
        });
        if (!entry) throw new Error("audit_unavailable");
        guard.assert();
        attempted = true;
        const raw = await updater.run(
          "docker-operation-execute " +
            item._id +
            " " +
            item.releaseSha +
            " " +
            item.preview.containerId +
            " " +
            item.action
        );
        ({ status, result } = outcome(item, raw));
        guard.assert();
      } catch {
        status = attempted ? "unknown" : "failed";
        result = { code: attempted ? "outcome_unknown" : "not_started" };
      }
      await Operation.updateOne(
        { _id: item._id, owner: req.user._id, status: "running" },
        { $set: { status, result, finishedAt: new Date() } }
      );
      await audit.record(req, {
        action: "docker.operation_" + status,
        resource: "docker",
        target: item._id,
        metadata: { action: item.action, ...item.preview, result }
      });
      publishOwner(req.user._id);
      const saved = await owned(req, item._id);
      observe(saved);
      return saved;
    },
    { key: "docker-operations" }
  );
}
async function approval(req, input = {}) {
  grant(req);
  if (
    input.confirmed !== true ||
    !FULL_ID.test(String(input.containerId || "")) ||
    !["grant", "revoke"].includes(input.mode)
  )
    throw new AppError(400, "errors.validation");
  const sha = identity.current().releaseSha;
  if (!sha || !(await updater.available())) throw new AppError(503, "errors.service_unavailable");
  return locks.run(
    "docker-operation",
    async guard => {
      guard.assert();
      const logged = await audit.record(req, {
        action: "docker.operation_approval_requested",
        resource: "docker",
        target: input.containerId,
        metadata: { mode: input.mode }
      });
      if (!logged) throw new AppError(503, "errors.service_unavailable");
      guard.assert();
      const result = await updater.run("docker-operation-approval " + input.containerId + " " + sha + " " + input.mode);
      if (result?.status !== (input.mode === "grant" ? "approved" : "revoked"))
        throw new AppError(503, "errors.service_unavailable");
      await audit.record(req, {
        action: "docker.operation_approval_" + result.status,
        resource: "docker",
        target: input.containerId,
        metadata: { mode: input.mode, host: result.host, project: result.project, service: result.service }
      });
      publishOwner(req.user._id);
      return result;
    },
    { key: "docker-operations" }
  );
}
const checks = new Set(["checking", "ready", "unhealthy", "timeout", "unverified", "changed"]);
const observing = new Map();
const observationLimit = 12 * 60000;
function outcome(item, receipt) {
  const unknown = code => ({ status: "unknown", result: { code } });
  if (!receipt || receipt.requestId !== String(item._id) || !STATES.has(receipt.status))
    return unknown("receipt_unavailable");
  // A refusal before executing the command may have only a request ID and reason.
  const denied = receipt.status === "failed" && ["deploy_busy", "host_busy", "release_changed"].includes(receipt.code);
  if (
    !denied &&
    (receipt.host !== item.preview.host ||
      receipt.containerId !== item.preview.containerId ||
      receipt.action !== item.action)
  )
    return unknown("receipt_mismatch");
  const result = {
    code: String(receipt.code || "outcome_unknown").slice(0, 80),
    state: String(receipt.state || "unknown").slice(0, 30),
    host: item.preview.host,
    finishedAt: receipt.finishedAt || null
  };
  if (receipt.status === "succeeded") {
    if (result.state !== (item.action === "stop" ? "exited" : "running")) return unknown("unexpected_state");
    if (item.action !== "stop") {
      const check = receipt.verification;
      result.verification = checks.has(check?.status) ? check.status : "unverified";
      if (Number.isFinite(Date.parse(check?.checkedAt))) result.checkedAt = new Date(check.checkedAt);
      else result.verification = "unverified";
    }
  }
  return { status: receipt.status, result };
}

function pendingCheck(row) {
  return row.status === "succeeded" && row.result?.verification === "checking";
}

async function reconcile(item, req) {
  const checking = pendingCheck(item);
  if (!checking && !["running", "unknown"].includes(item.status)) return item;
  let raw;
  try {
    raw = await updater.run("docker-operation-receipt " + item._id);
  } catch {
    raw = null;
  }
  const next = outcome(item, raw);
  if (checking) {
    // A late or unavailable host must never undo the recorded outcome of a command.
    if (next.status !== "succeeded" || next.result.verification === "checking") {
      if (Date.now() - new Date(item.startedAt).getTime() < observationLimit) return item;
      next.status = item.status;
      next.result = { ...item.result, verification: "unverified" };
    }
  } else if (next.status === "unknown") {
    return { ...item, ...next };
  }
  const where = { _id: item._id, owner: item.owner, status: item.status };
  if (checking) where["result.verification"] = "checking";
  const updated = await Operation.findOneAndUpdate(
    where,
    { $set: { ...next, finishedAt: new Date() } },
    { returnDocument: "after" }
  ).lean();
  if (!updated) return Operation.findOne({ _id: item._id, owner: item.owner }).lean();
  await audit.record(req, {
    action: "docker.operation_reconciled",
    resource: "docker",
    target: item._id,
    metadata: {
      status: next.status,
      verification: next.result.verification,
      host: item.preview.host,
      action: item.action
    }
  });
  publishOwner(item.owner);
  return updated;
}

// Coalesce observers by request, never hold a request, account or token in a timer.
function observe(item) {
  if (!item || !item.startedAt || (!pendingCheck(item) && !["running", "unknown"].includes(item.status))) return;
  const id = String(item._id);
  const age = Date.now() - new Date(item.startedAt).getTime();
  if (observing.has(id) || observing.size >= 8 || !Number.isFinite(age)) return;
  if (age > observationLimit && !pendingCheck(item)) return;
  const timer = setTimeout(
    async () => {
      let row;
      try {
        row = await Operation.findById(id).lean();
        if (row) row = await reconcile(row, null);
      } catch {
        // A transient read error is recoverable via the original receipt, without a retry of execute.
      } finally {
        observing.delete(id);
        if (row && Date.now() - new Date(row.startedAt).getTime() < observationLimit + 15000) observe(row);
      }
    },
    age > observationLimit ? 1000 : 6000
  );
  timer.unref?.();
  observing.set(id, timer);
}

async function status(req, id) {
  const item = await owned(req, id);
  const updated = await reconcile(item, req);
  if (!updated) throw new AppError(404, "errors.not_found");
  observe(updated);
  return updated;
}
module.exports = { prepare, execute, history, status, approval, grant, valid, observe };
