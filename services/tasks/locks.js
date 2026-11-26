"use strict";
const mongoose = require("mongoose");
const OperationLock = require("../../models/OperationLock");
const CoreJob = require("../../models/CoreJob");
const AppError = require("../appError");
const redaction = require("./redaction");

function leaseState(item, now) {
  const deadlines = [item?.expiresAt, item?.leaseUntil]
    .filter(Boolean)
    .map(value => new Date(value).getTime())
    .filter(Number.isFinite);
  if (!deadlines.length) return "unknown";
  return Math.max(...deadlines) > now.getTime() ? "active" : "expired";
}
function lastSlot(value) {
  if (value == null) return null;
  const slot = Number(value);
  return Number.isSafeInteger(slot) && slot >= 0 ? slot : null;
}
function serializeOperationLock(item, now) {
  const state = leaseState(item, now);
  return {
    id: redaction.safeText(item._id, 100),
    kind: redaction.safeText(item.kind || "", 60),
    owner: redaction.safeText(item.owner || item.workerId || "", 120),
    workerId: redaction.safeText(item.workerId || "", 120),
    status: redaction.safeText(item.status || "", 40),
    lastSlot: lastSlot(item.lastSlot),
    expiresAt: item.expiresAt || item.leaseUntil || null,
    leaseUntil: item.leaseUntil || null,
    leaseState: state,
    active: state === "active",
    source: "operation-lock"
  };
}
function serializeCoreJob(item, now) {
  const state = leaseState(item, now);
  return {
    id: String(item._id),
    kind: redaction.safeText(item.name, 120),
    status: redaction.safeText(item.status || "", 40),
    nodeId: redaction.safeText(item.targetNode || "", 160),
    owner: redaction.safeText(item.workerId || "", 120),
    workerId: redaction.safeText(item.workerId || "", 120),
    leaseUntil: item.leaseUntil || null,
    lockedAt: item.lockedAt || null,
    leaseState: state,
    active: state === "active",
    source: "core-job"
  };
}
async function inspect({ limit = 50, activeOnly = true } = {}) {
  const parsedLimit = Number(limit);
  const safeLimit = Number.isSafeInteger(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 50;
  const now = new Date();
  const operationLockFilter = activeOnly ? { $or: [{ expiresAt: { $gt: now } }, { leaseUntil: { $gt: now } }] } : {};
  const coreJobFilter = activeOnly ? { status: "running", leaseUntil: { $gt: now } } : { status: "running" };
  const [lockRows, jobRows] = await Promise.all([
    OperationLock.find(operationLockFilter)
      .select("_id kind owner expiresAt status lastSlot workerId leaseUntil")
      .sort({ expiresAt: 1, leaseUntil: 1 })
      .limit(safeLimit + 1)
      .lean(),
    CoreJob.find(coreJobFilter)
      .select("_id name status targetNode workerId leaseUntil lockedAt")
      .sort({ leaseUntil: 1 })
      .limit(safeLimit + 1)
      .lean()
  ]);
  const locks = lockRows.slice(0, safeLimit).map(item => serializeOperationLock(item, now));
  const jobs = jobRows.slice(0, safeLimit).map(item => serializeCoreJob(item, now));
  return {
    checkedAt: now.toISOString(),
    limit: safeLimit,
    truncated: lockRows.length > safeLimit || jobRows.length > safeLimit,
    counts: { operationLocks: locks.length, coreJobs: jobs.length },
    waiterTelemetry: { available: false, reason: "native_waiter_telemetry_unavailable" },
    locks,
    jobs
  };
}
async function inspectTaskLock(task) {
  if (!task) throw new AppError(404, "errors.not_found");
  const output = { operationLocks: [], coreJob: null };
  const metadata = task.metadata || {};
  const lockKey = metadata.lockKey;
  if (typeof lockKey === "string" && lockKey.length <= 120) {
    const doc = await OperationLock.findById(lockKey)
      .select("_id kind owner expiresAt status workerId leaseUntil")
      .lean();
    if (doc)
      output.operationLocks.push({
        id: String(doc._id),
        kind: redaction.safeText(doc.kind || "", 60),
        owner: redaction.safeText(doc.owner || doc.workerId || "", 120),
        expiresAt: doc.expiresAt || doc.leaseUntil,
        active: new Date(doc.expiresAt || doc.leaseUntil || 0) > new Date(),
        source: "operation-lock"
      });
  }
  const coreJobId = metadata.coreJobId || (task.sourceNamespace === "core-job" && task.sourceId);
  if (coreJobId && mongoose.Types.ObjectId.isValid(String(coreJobId))) {
    const job = await CoreJob.findById(coreJobId)
      .select("_id name status workerId targetNode leaseUntil lockedAt")
      .lean();
    if (job)
      output.coreJob = {
        id: String(job._id),
        kind: redaction.safeText(job.name, 120),
        status: job.status,
        owner: redaction.safeText(job.workerId || "", 120),
        nodeId: redaction.safeText(job.targetNode || "", 160),
        leaseUntil: job.leaseUntil,
        lockedAt: job.lockedAt
      };
  }
  return output;
}
module.exports = { inspect, inspectTaskLock, leaseState, serializeOperationLock, serializeCoreJob };
