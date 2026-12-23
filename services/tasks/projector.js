"use strict";
const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const registry = require("./registry");
const kinds = require("./kinds");
const stateMachine = require("./stateMachine");
const redaction = require("./redaction");
function safeCounter(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number))) : 0;
}
function dateValue(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("task_observation_time_invalid");
  return date;
}
function objectId(value, field) {
  if (value == null || value === "") return null;
  if (!mongoose.Types.ObjectId.isValid(String(value))) throw new Error("task_observation_" + field + "_invalid");
  return new mongoose.Types.ObjectId(String(value));
}
function normalizeObservation(adapterId, raw) {
  if (!raw || typeof raw !== "object") throw new Error("task_observation_invalid");
  const namespace = String(raw.sourceNamespace || adapterId).trim();
  const sourceId = String(raw.sourceId || "").trim();
  if (
    !/^[a-zA-Z0-9_.:/-]{1,120}$/.test(namespace) ||
    !sourceId ||
    sourceId.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(sourceId)
  )
    throw new Error("task_observation_identity_invalid");
  const kind = String(raw.kind || "");
  const catalog = kinds.get(kind);
  if (!catalog) throw new Error("task_observation_kind_unregistered");
  const status = raw.status && stateMachine.isStatus(raw.status) ? raw.status : "unknown";
  const progressInput = Number.isFinite(raw.progress) ? { percent: raw.progress } : raw.progress || {};
  const progress = stateMachine.normalizeProgress(progressInput);
  const source = ["admin", "cron", "core-job", "host", "github", "worker", "system", "external"].includes(raw.source)
    ? raw.source
    : "external";
  const occurredAt = dateValue(raw.occurredAt) || new Date();
  const sourceVersion =
    raw.sourceVersion === undefined ? safeCounter(occurredAt.getTime()) : safeCounter(raw.sourceVersion);
  return {
    kind,
    category: catalog.category,
    title: redaction.safeText(raw.title || catalog.name || kind, 180),
    titleKey: redaction.safeText(raw.titleKey || "", 120),
    source,
    sourceNamespace: namespace,
    sourceId,
    sourceEventId: raw.sourceEventId ? redaction.safeText(raw.sourceEventId, 200) : "",
    nativeStatus: redaction.safeText(raw.nativeStatus || "", 80),
    status,
    isTerminal: stateMachine.isTerminal(status, raw.isTerminal),
    outcome: redaction.safeText(raw.outcome || "", 80),
    sourceVersion,
    occurredAt,
    queuedAt: dateValue(raw.queuedAt),
    scheduledAt: dateValue(raw.scheduledAt),
    startedAt: dateValue(raw.startedAt),
    finishedAt: dateValue(raw.finishedAt),
    stage: redaction.safeText(raw.stage || "", 120),
    progress,
    progressUnit: redaction.safeText(raw.progressUnit || "", 40),
    message: redaction.safeText(raw.message || "", 500),
    errorCode: redaction.safeText(raw.errorCode || "", 120),
    errorMessage: redaction.safeText(raw.errorMessage || "", 1000),
    blockedReason: redaction.safeText(raw.blockedReason || "", 500),
    retryable: raw.retryable === true,
    durable: raw.durable === true,
    attempt: Math.max(1, safeCounter(raw.attempt, 1)),
    maxAttempts: Math.max(1, safeCounter(raw.maxAttempts, 1)),
    nodeId: redaction.safeText(raw.nodeId || "", 160),
    engine: redaction.safeText(raw.engine || adapterId, 60),
    correlationId: redaction.safeText(raw.correlationId || "", 120),
    resourceType: redaction.safeText(raw.resource?.type || raw.resourceType || "", 60),
    resourceId: redaction.safeText(raw.resource?.id || raw.resourceId || "", 200),
    resourceScope: redaction.safeText(raw.resource?.scope || raw.resourceScope || "", 120),
    parentTaskId: objectId(raw.parentTaskId, "parent_task_id"),
    linkTaskId: objectId(raw.linkTaskId, "link_task_id"),
    actor: objectId(raw.actor, "actor_id"),
    metadata: redaction.sanitizeMetadata(raw.metadata),
    capabilities: redaction.sanitizeMetadata(raw.capabilities),
    lastSeenAt: new Date(),
    lastReconciledAt: new Date(),
    stale: false
  };
}
function assertIdentityCompatible(task, observation) {
  if (!task) return;
  const existing = task.toObject ? task.toObject() : task;
  if (existing.kind !== observation.kind || (existing.category && existing.category !== observation.category))
    throw Object.assign(new Error("task_native_identity_conflict"), { code: "task_native_identity_conflict" });
  if (existing.resourceScope && observation.resourceScope && existing.resourceScope !== observation.resourceScope)
    throw Object.assign(new Error("task_resource_scope_conflict"), { code: "task_resource_scope_conflict" });
  if (
    existing.sourceId &&
    (existing.sourceId !== observation.sourceId || existing.sourceNamespace !== observation.sourceNamespace)
  )
    throw Object.assign(new Error("task_native_identity_conflict"), { code: "task_native_identity_conflict" });
}
async function apply(adapterId, observation, { correction = false } = {}) {
  const normalized = normalizeObservation(adapterId, observation);
  const linkedTask = normalized.linkTaskId ? await SystemTask.findById(normalized.linkTaskId) : null;
  if (linkedTask?.erasedAt) return { task: null, applied: false, deleted: true };
  const cronObservation =
    adapterId === "cron-run" && normalized.kind === "cron.run" && normalized.sourceNamespace === "cron-run";
  if (normalized.linkTaskId && !linkedTask) {
    if (!cronObservation)
      throw Object.assign(new Error("task_link_target_missing"), { code: "task_link_target_missing" });
    // A fresh-host restore deliberately has no old SystemTask journal. The
    // native CronRun remains useful, but its missing historical link cannot be
    // revived. Project it by its own native identity, without changing CronRun
    // or pretending the old timeline was recovered. Other adapters fail closed.
    normalized.linkTaskId = null;
    normalized.metadata = { ...normalized.metadata, nativeTaskHistoryMissing: true };
  }
  const identityTask = await SystemTask.findOne({
    sourceNamespace: normalized.sourceNamespace,
    sourceId: normalized.sourceId
  });
  if (identityTask?.erasedAt) return { task: null, applied: false, deleted: true };
  if (linkedTask && identityTask && String(linkedTask._id) !== String(identityTask._id))
    throw Object.assign(new Error("task_native_identity_conflict"), { code: "task_native_identity_conflict" });
  const legacy = linkedTask?.toObject ? linkedTask.toObject() : linkedTask;
  if (
    cronObservation &&
    legacy?.kind === "cron" &&
    // Pre-Task-Center rows have neither identity field; newer direct tasks
    // carry their own ID in the system-task namespace. Never accept a partial
    // or conflicting identity, even if the native metadata happens to match.
    ((!legacy.sourceNamespace && !legacy.sourceId) ||
      (legacy.sourceNamespace === "system-task" && String(legacy.sourceId || "") === String(legacy._id))) &&
    normalized.resourceType === "cron-job" &&
    normalized.resourceId !== "" &&
    String(legacy.metadata?.runId || "") === normalized.sourceId &&
    String(legacy.metadata?.jobId || "") === normalized.resourceId
  ) {
    // Existing cron runs already have a directly maintained SystemTask. Keep
    // that identity/timeline rather than rebind it or invent a duplicate. This
    // is not evidence that a retained post-restore status is current.
    return { task: legacy, created: false, applied: false, linkedLegacy: true };
  }
  assertIdentityCompatible(linkedTask, normalized);
  assertIdentityCompatible(identityTask, normalized);
  let task = linkedTask || identityTask;
  let newlyLinked = false;
  if (linkedTask && !linkedTask.sourceId) {
    const linked = await registry.linkNative(
      linkedTask._id,
      {
        sourceNamespace: normalized.sourceNamespace,
        sourceId: normalized.sourceId,
        source: normalized.source,
        sourceVersion: normalized.sourceVersion,
        nativeStatus: ""
      },
      { returnMeta: true }
    );
    task = linked.task;
    newlyLinked = linked.linked;
  }
  if (!task) {
    try {
      const created = await registry.create({
        ...normalized,
        source: normalized.source,
        status: normalized.status,
        isTerminal: normalized.isTerminal,
        sourceNamespace: normalized.sourceNamespace,
        sourceId: normalized.sourceId,
        sourceVersion: normalized.sourceVersion,
        durable: observation.durable === true
      });
      task = created.task;
      if (task?.erasedAt) return { task: null, applied: false, deleted: true };
      if (created.created) {
        await registry.recordEvent(task._id, {
          type: "task.native_observed",
          sourceNamespace: normalized.sourceNamespace,
          sourceEventId: normalized.sourceEventId,
          occurredAt: normalized.occurredAt,
          safeMessage: normalized.message || "Native task observed",
          stage: normalized.stage,
          nodeRef: normalized.nodeId,
          metadataSafe: { nativeStatus: normalized.nativeStatus, sourceVersion: normalized.sourceVersion }
        });
        await registry.notify(task._id, "observed");
      }
      return { task, created: created.created, applied: created.created };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      task = await SystemTask.findOne({ sourceNamespace: normalized.sourceNamespace, sourceId: normalized.sourceId });
      if (!task) throw error;
    }
  }
  const existing = task.toObject ? task.toObject() : task;
  if (existing.erasedAt) return { task: null, applied: false, deleted: true };
  const existingTerminal = existing.isTerminal === true || stateMachine.isTerminal(existing.status);
  const allowEqualSourceVersion =
    newlyLinked ||
    (existing.lastReconciledAt == null && Number(existing.sourceVersion || 0) === normalized.sourceVersion);
  if (registry.isSourceVersionStale(existing, normalized.sourceVersion, { allowEqual: allowEqualSourceVersion }))
    return { task: existing, created: false, applied: false, stale: true };
  if (existingTerminal && !normalized.isTerminal && (!correction || adapterId === "github-actions"))
    return { task: existing, created: false, applied: false, stale: true };
  if (normalized.linkTaskId) {
    normalized.metadata = redaction.sanitizeMetadata({
      ...(existing.metadata || {}),
      ...(normalized.metadata || {}),
      nativeCronRunId: normalized.sourceId,
      nativeCronNamespace: normalized.sourceNamespace
    });
  }
  if (normalized.status !== existing.status) {
    const transitionInput = {
      ...normalized,
      isTerminal: normalized.isTerminal,
      sourceNamespace: normalized.sourceNamespace,
      sourceEventId: normalized.sourceEventId,
      occurredAt: normalized.occurredAt,
      authoritativeCorrection: correction && existingTerminal,
      observedBackup: correction && adapterId === "backup-host" && normalized.sourceNamespace === "backup-host",
      correctionReason: correction ? "authoritative_native_reconciliation" : ""
    };
    let outcome = await registry.transition(existing._id, normalized.status, transitionInput, {
      returnMeta: true,
      allowEqualSourceVersion
    });
    if (
      !outcome.applied &&
      !outcome.stale &&
      outcome.task.status === normalized.status &&
      Number(outcome.task.sourceVersion || 0) < normalized.sourceVersion
    ) {
      outcome = await registry.update(
        existing._id,
        {
          ...normalized,
          authoritativeCorrection: correction,
          correctionReason: correction ? "authoritative_native_reconciliation" : ""
        },
        {
          type: "task.native_observed",
          sourceNamespace: normalized.sourceNamespace,
          sourceEventId: normalized.sourceEventId,
          occurredAt: normalized.occurredAt,
          message: normalized.message,
          stage: normalized.stage
        },
        { returnMeta: true, allowEqualSourceVersion }
      );
    }
    return { task: outcome.task, created: false, applied: outcome.applied, stale: outcome.stale };
  }
  const outcome = await registry.update(
    existing._id,
    {
      ...normalized,
      authoritativeCorrection: correction,
      correctionReason: correction ? "authoritative_native_reconciliation" : ""
    },
    {
      type: "task.native_observed",
      sourceNamespace: normalized.sourceNamespace,
      sourceEventId: normalized.sourceEventId,
      occurredAt: normalized.occurredAt,
      message: normalized.message,
      stage: normalized.stage
    },
    { returnMeta: true, allowEqualSourceVersion }
  );
  return { task: outcome.task, created: false, applied: outcome.applied, stale: outcome.stale };
}
module.exports = { normalizeObservation, assertIdentityCompatible, apply };
