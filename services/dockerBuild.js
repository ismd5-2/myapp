"use strict";
/** D4: owner-scoped immutable build jobs. Host receipts own execution/lifecycle. */
const Job = require("../models/DockerBuildJob");
const SystemTask = require("../models/SystemTask");
const systemTasks = require("./systemTasks");
const perms = require("./permissionEngine");
const updater = require("./systemUpdates");
const identity = require("./releaseIdentity");
const audit = require("./audit");
const locks = require("./operationLock");
const AppError = require("./appError");
const sanitizeLog = require("./dockerObserve").safe;
const MODES = new Set(["build", "update"]);
const ID = /^[a-f0-9]{24}$/;
const KEY = /^[a-z0-9][a-z0-9_-]{0,35}$/;
const COMPLETE = new Set(["succeeded", "failed", "unknown"]);
const listeners = new Map();
let timer = null,
  busy = false;
function grant(req) {
  if (req.user?.role !== "admin" || !perms.can(req.user, "docker.deploy")) throw new AppError(403, "errors.forbidden");
}
function check(project, service, mode) {
  if (
    typeof project !== "string" ||
    typeof service !== "string" ||
    !KEY.test(project) ||
    project.length < 2 ||
    !KEY.test(service) ||
    !MODES.has(mode)
  )
    throw new AppError(400, "errors.validation");
}
function checkId(value) {
  if (typeof value !== "string" || !ID.test(value)) throw new AppError(404, "errors.not_found");
  return value;
}
function notice(req) {
  try {
    require("./realtime").emitLocalUser(String(req.user._id), "system:docker-build-changed", {});
  } catch {}
}
async function owned(req, id) {
  grant(req);
  const job = await Job.findOne({ _id: checkId(id), owner: req.user._id }).lean();
  if (!job) throw new AppError(404, "errors.not_found");
  return job;
}
async function history(req) {
  grant(req);
  return require("./dockerHistoryPaging")(Job, req, [
    "mode",
    "status",
    "preview.project",
    "preview.service",
    "preview.sourceSha"
  ]);
}
async function approval(req, body = {}) {
  grant(req);
  check(body.project, body.service, body.mode);
  if (!["grant", "revoke"].includes(body.action) || body.confirmed !== true)
    throw new AppError(400, "errors.validation");
  const releaseSha = identity.current().releaseSha;
  if (!releaseSha || !(await updater.available())) throw new AppError(503, "errors.service_unavailable");
  return locks.run(
    "docker-build-approval",
    async guard => {
      guard.assert();
      const logged = await audit.record(req, {
        action: "docker.build_approval_requested",
        resource: "docker-build",
        target: body.project + "/" + body.service,
        metadata: { mode: body.mode, action: body.action }
      });
      if (!logged) throw new AppError(503, "errors.service_unavailable");
      guard.assert();
      const result = await updater.run(
        "docker-build-approval " +
          body.project +
          " " +
          body.service +
          " " +
          body.mode +
          " " +
          releaseSha +
          " " +
          body.action
      );
      if (
        result?.status !== (body.action === "grant" ? "approved" : "revoked") ||
        result?.project !== body.project ||
        result?.service !== body.service ||
        result?.mode !== body.mode
      )
        throw new AppError(503, "errors.service_unavailable");
      await audit.record(req, {
        action: "docker.build_approval_" + result.status,
        resource: "docker-build",
        target: body.project + "/" + body.service,
        metadata: { mode: body.mode, host: result.host }
      });
      notice(req);
      return result;
    },
    { key: "docker-build-start" }
  );
}
async function prepare(req, body = {}) {
  grant(req);
  check(body.project, body.service, body.mode);
  const releaseSha = identity.current().releaseSha;
  if (!releaseSha || !(await updater.available())) throw new AppError(503, "errors.service_unavailable");
  const p = await updater.run("docker-build-preview " + body.project + " " + body.service + " " + body.mode);
  if (
    p.project !== body.project ||
    p.service !== body.service ||
    p.mode !== body.mode ||
    !p.host ||
    !/^[a-f0-9]{40}$/.test(p.sourceSha || "") ||
    !/^(none|sha256:[a-f0-9]{64})$/.test(p.beforeImage || "") ||
    !p.imageRef
  )
    throw new AppError(409, "errors.validation");
  const doc = await Job.create({
    owner: req.user._id,
    mode: p.mode,
    releaseSha,
    expiresAt: new Date(Date.now() + 300000),
    preview: {
      host: String(p.host).slice(0, 160),
      project: p.project,
      service: p.service,
      mode: p.mode,
      sourceSha: p.sourceSha,
      imageRef: String(p.imageRef).slice(0, 160),
      beforeImage: p.beforeImage,
      beforeContainer: String(p.beforeContainer || "none").slice(0, 80),
      impact: p.impact,
      rollbackEligible: p.rollbackEligible === true,
      checkedAt: p.checkedAt
    }
  });
  const entry = await audit.record(req, {
    action: "docker.build_prepared",
    resource: "docker-build",
    target: doc._id,
    metadata: { mode: doc.mode, ...doc.preview }
  });
  if (!entry) {
    await Job.deleteOne({ _id: doc._id });
    throw new AppError(503, "errors.service_unavailable");
  }
  notice(req);
  return doc.toObject();
}
async function start(req, id, body = {}) {
  const before = await owned(req, id);
  if (body.confirmed !== true) throw new AppError(400, "errors.validation");
  if (COMPLETE.has(before.status) || ["queued", "running"].includes(before.status)) return before;
  if (before.status !== "prepared" || new Date(before.expiresAt) <= new Date())
    throw new AppError(409, "errors.validation");
  if (before.releaseSha !== identity.current().releaseSha) throw new AppError(409, "errors.service_unavailable");
  return locks.run(
    "docker-build",
    async guard => {
      const job = await Job.findOneAndUpdate(
        { _id: before._id, owner: req.user._id, status: "prepared", expiresAt: { $gt: new Date() } },
        { $set: { status: "queued", startedAt: new Date() } },
        { returnDocument: "after" }
      ).lean();
      if (!job) throw new AppError(409, "errors.validation");
      let attempted = false;
      let status = "failed";
      let result = { code: "not_started" };
      try {
        guard.assert();
        const entry = await audit.record(req, {
          action: "docker.build_confirmed",
          resource: "docker-build",
          target: job._id,
          metadata: { mode: job.mode, ...job.preview }
        });
        if (!entry) throw new Error("audit_unavailable");
        guard.assert();
        const task = await SystemTask.create({
          kind: "docker.build",
          title: "Docker " + job.mode + ": " + job.preview.project + "/" + job.preview.service,
          status: "running",
          category: "infrastructure",
          source: "host",
          sourceNamespace: "docker-build",
          sourceId: String(job._id),
          engine: "docker-build",
          progress: null,
          progressMode: "indeterminate",
          stage: job.mode === "build" ? "docker_build" : "docker_update",
          actor: req.user._id,
          workerId: "docker-build-host",
          leaseUntil: new Date(Date.now() + 600000),
          metadata: { dockerBuildJobId: String(job._id), host: job.preview.host }
        });
        await Job.updateOne(
          { _id: job._id, owner: req.user._id, status: "queued" },
          { $set: { systemTaskId: task._id } }
        );
        await systemTasks.notifyLocal();
        guard.assert();
        attempted = true;
        const p = job.preview;
        const host = await updater.run(
          "docker-build-start " +
            job._id +
            " " +
            job.releaseSha +
            " " +
            p.project +
            " " +
            p.service +
            " " +
            job.mode +
            " " +
            p.sourceSha +
            " " +
            p.beforeImage +
            " " +
            p.beforeContainer
        );
        if (String(host.jobId) !== String(job._id)) throw new Error("receipt_mismatch");
        status = ["queued", "running", "succeeded", "failed", "unknown"].includes(host.status)
          ? host.status
          : "unknown";
        result = { code: String(host.code || "pending").slice(0, 80) };
        guard.assert();
      } catch {
        status = attempted ? "unknown" : "failed";
        result = { code: attempted ? "receipt_unconfirmed" : "not_started" };
      }
      const linked = await Job.findOne({ _id: job._id, owner: req.user._id }).lean();
      if (linked?.systemTaskId && COMPLETE.has(status)) {
        await SystemTask.updateOne(
          { _id: linked.systemTaskId, status: "running" },
          {
            $set: {
              status: status === "succeeded" ? "success" : "failed",
              isTerminal: true,
              progress: null,
              progressMode: "indeterminate",
              message: result.code,
              finishedAt: new Date(),
              leaseUntil: null
            }
          }
        );
        await systemTasks.notifyLocal();
      }
      await Job.updateOne(
        { _id: job._id, owner: req.user._id, status: "queued" },
        { $set: { status, result, finishedAt: COMPLETE.has(status) ? new Date() : null } }
      );
      await audit.record(req, {
        action: "docker.build_" + status,
        resource: "docker-build",
        target: job._id,
        metadata: { mode: job.mode, project: job.preview.project, service: job.preview.service, status, result }
      });
      notice(req);
      return owned(req, String(job._id));
    },
    { key: "docker-build-start" }
  );
}
function scrub(raw) {
  const safeFields = [
    "jobId",
    "status",
    "code",
    "mode",
    "project",
    "service",
    "host",
    "sourceSha",
    "beforeImage",
    "afterImage",
    "beforeContainer",
    "rollback",
    "startedAt",
    "finishedAt",
    "updatedEpoch"
  ];
  const data = {};
  for (const field of safeFields) if (raw[field] !== undefined) data[field] = raw[field];
  data.logTail = String(raw.logTail || "")
    .split("\n")
    .slice(-140)
    .map(sanitizeLog)
    .join("\n")
    .slice(-12000);
  return data;
}
async function status(req, id) {
  const job = await owned(req, id);
  if (job.status === "prepared") return { ...job, progress: null };
  let receipt;
  try {
    receipt = await updater.run("docker-build-status " + id);
  } catch {
    return { ...job, progress: { status: "unknown", code: "host_offline", logTail: "" } };
  }
  if (
    receipt?.jobId !== id ||
    !["queued", "running", "succeeded", "failed", "unknown"].includes(receipt.status) ||
    receipt.project !== job.preview.project ||
    receipt.service !== job.preview.service ||
    receipt.mode !== job.mode ||
    receipt.sourceSha !== job.preview.sourceSha
  )
    return { ...job, progress: { status: "unknown", code: "receipt_mismatch", logTail: "" } };
  const progress = scrub(receipt);
  if (job.status !== progress.status && (job.status === "unknown" || !COMPLETE.has(job.status))) {
    await Job.updateOne(
      { _id: job._id, owner: req.user._id, status: { $in: ["queued", "running", "unknown"] } },
      {
        $set: {
          status: progress.status,
          result: { code: progress.code, imageId: progress.afterImage, rollback: progress.rollback },
          finishedAt: COMPLETE.has(progress.status) ? new Date() : null
        }
      }
    );
    await audit.record(req, {
      action: "docker.build_reconciled",
      resource: "docker-build",
      target: job._id,
      metadata: {
        status: progress.status,
        code: progress.code,
        project: job.preview.project,
        service: job.preview.service
      }
    });
    if (job.systemTaskId && COMPLETE.has(progress.status)) {
      await SystemTask.updateOne(
        { _id: job.systemTaskId, status: { $in: ["running", "failed"] } },
        {
          $set: {
            status: progress.status === "succeeded" ? "success" : "failed",
            isTerminal: true,
            progress: null,
            progressMode: "indeterminate",
            message: progress.code || "",
            finishedAt: new Date(),
            leaseUntil: null
          }
        }
      );
      await systemTasks.notifyLocal();
    }
    notice(req);
  }
  return { ...job, status: progress.status, progress };
}
function permitted(socket) {
  return (
    socket.connected &&
    socket.data.userId &&
    socket.data.role === "admin" &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    perms.can(socket.data.user, "docker.deploy")
  );
}
async function watch(socket, id) {
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  if (id === null) {
    unwatch(socket);
    return null;
  }
  checkId(id);
  if (!listeners.has(socket) && listeners.size >= 10) throw new AppError(503, "errors.service_unavailable");
  const user = { _id: socket.data.userId, role: "admin" };
  const job = await owned({ user }, id);
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  listeners.set(socket, { id, user });
  if (!timer) {
    timer = setInterval(() => {
      void publish();
    }, 5000);
    timer.unref?.();
  }
  return { id, status: job.status };
}
async function publish() {
  if (busy) return;
  busy = true;
  try {
    for (const [socket, sub] of listeners) {
      if (!permitted(socket)) {
        unwatch(socket);
        continue;
      }
      try {
        const update = await status({ user: sub.user }, sub.id);
        if (listeners.get(socket) === sub && permitted(socket))
          socket.emit("system:docker-build", { id: sub.id, status: update.status, progress: update.progress || null });
      } catch {
        unwatch(socket);
      }
    }
  } finally {
    busy = false;
  }
}
function unwatch(socket) {
  listeners.delete(socket);
  if (!listeners.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}
function close() {
  listeners.clear();
  if (timer) clearInterval(timer);
  timer = null;
}
module.exports = { prepare, approval, start, status, history, watch, unwatch, close, grant, check, scrub };
