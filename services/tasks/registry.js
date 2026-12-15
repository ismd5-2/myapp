"use strict";

const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const TaskEvent = require("../../models/TaskEvent");
const TaskStep = require("../../models/TaskStep");
const AppError = require("../appError");
const kinds = require("./kinds");
const state = require("./stateMachine");
const redaction = require("./redaction");
const journal = require("./journal");
const MAX_RETRIES = 8;
const JOURNALED_EVENTS = new Set([
  "task.created",
  "task.status_changed",
  "task.status_corrected",
  "task.terminality_changed"
]);
const cleanEnum = (value, allowed, fallback = "") => (allowed.includes(value) ? value : fallback);
const objectId = value =>
  mongoose.Types.ObjectId.isValid(String(value || "")) ? new mongoose.Types.ObjectId(String(value)) : null;

function safeIdentity(value, max = 200) {
  const text = String(value ?? "").trim();
  if (!text || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) throw new AppError(400, "errors.validation");
  return text;
}
function versionFilter(current) {
  return Number.isFinite(Number(current.version))
    ? { version: Number(current.version) }
    : { version: { $exists: false } };
}
function assertTaskId(value) {
  const id = objectId(value);
  if (!id) throw new AppError(400, "errors.validation");
  return id;
}
function taskError(code, status = 409) {
  const error = new AppError(status, "errors.validation");
  error.code = code;
  error.message = code;
  return error;
}
function safeCounter(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number))) : fallback;
}
function isSourceVersionStale(current, incoming, { allowEqual = false } = {}) {
  if (incoming === undefined || incoming === null) return false;
  const incomingVersion = safeCounter(incoming);
  const currentVersion = safeCounter(current?.sourceVersion);
  const equalAllowed = allowEqual && current?.lastReconciledAt == null;
  return equalAllowed ? incomingVersion < currentVersion : incomingVersion <= currentVersion;
}
function dateValue(value) {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new AppError(400, "errors.validation");
  return date;
}
function progressPatch(patch = {}, current = {}) {
  const supplied =
    patch.progress && typeof patch.progress === "object" && !(patch.progress instanceof Date) ? patch.progress : null;
  const own = (value, key) => Object.hasOwn(value, key);
  return state.normalizeProgress({
    completed: own(patch, "progressCompleted")
      ? patch.progressCompleted
      : supplied
        ? supplied.completed
        : own(patch, "progress")
          ? null
          : current.progressCompleted,
    total: own(patch, "progressTotal")
      ? patch.progressTotal
      : supplied && own(supplied, "total")
        ? supplied.total
        : current.progressTotal,
    percent: supplied ? supplied.percent : own(patch, "progress") ? patch.progress : current.progress,
    mode: own(patch, "progressMode")
      ? patch.progressMode
      : supplied && own(supplied, "mode")
        ? supplied.mode
        : current.progressMode
  });
}
function nativeFields(input = {}) {
  const sets = {};
  if (input.nativeStatus !== undefined) sets.nativeStatus = redaction.safeText(input.nativeStatus, 80);
  if (input.sourceVersion !== undefined) sets.sourceVersion = safeCounter(input.sourceVersion);
  if (input.stage !== undefined) sets.stage = redaction.safeText(input.stage, 120);
  if (input.message !== undefined) sets.message = redaction.safeText(input.message, 500);
  if (input.messageKey !== undefined) sets.messageKey = redaction.safeText(input.messageKey, 120);
  if (input.errorCode !== undefined)
    sets.errorCode = /^[a-zA-Z0-9_.:-]{0,120}$/.test(String(input.errorCode))
      ? String(input.errorCode)
      : "operation_failed";
  if (input.errorMessage !== undefined) sets.errorMessage = redaction.safeText(input.errorMessage, 1000);
  if (input.blockedReason !== undefined) sets.blockedReason = redaction.safeText(input.blockedReason, 500);
  if (input.outcome !== undefined) sets.outcome = redaction.safeText(input.outcome, 80);
  if (input.queuedAt != null) sets.queuedAt = dateValue(input.queuedAt);
  if (input.scheduledAt != null) sets.scheduledAt = dateValue(input.scheduledAt);
  if (input.startedAt != null) sets.startedAt = dateValue(input.startedAt);
  if (input.finishedAt != null) sets.finishedAt = dateValue(input.finishedAt);
  if (input.retryable !== undefined) sets.retryable = input.retryable === true;
  if (input.attempt !== undefined) sets.attempt = Math.max(1, safeCounter(input.attempt, 1));
  if (input.maxAttempts !== undefined) sets.maxAttempts = Math.max(1, safeCounter(input.maxAttempts, 1));
  if (input.nextRetryAt !== undefined) sets.nextRetryAt = dateValue(input.nextRetryAt);
  if (["progress", "progressCompleted", "progressTotal", "progressMode"].some(key => Object.hasOwn(input, key))) {
    const p = progressPatch(input);
    sets.progressMode = p.mode;
    sets.progress = p.percent;
    sets.progressCompleted = p.completed;
    sets.progressTotal = p.total;
  }
  if (input.progressUnit !== undefined) sets.progressUnit = redaction.safeText(input.progressUnit, 40);
  if (input.nodeId !== undefined) sets.nodeId = redaction.safeText(input.nodeId, 160);
  if (input.engine !== undefined) sets.engine = redaction.safeText(input.engine, 60);
  if (input.clearLease === true) {
    sets.workerId = "";
    sets.runToken = "";
    sets.leaseUntil = null;
  }
  if (input.heartbeatAt !== undefined) sets.heartbeatAt = dateValue(input.heartbeatAt);
  if (input.lastSeenAt !== undefined) sets.lastSeenAt = dateValue(input.lastSeenAt);
  if (input.stale !== undefined) sets.stale = input.stale === true;
  if (input.lastReconciledAt !== undefined) sets.lastReconciledAt = dateValue(input.lastReconciledAt);
  if (input.capabilities !== undefined) sets.capabilities = redaction.sanitizeMetadata(input.capabilities);
  if (input.result !== undefined) sets.result = redaction.sanitizeMetadata(input.result);
  if (input.metadata !== undefined) sets.metadata = redaction.sanitizeMetadata(input.metadata);
  return sets;
}

async function existingIdentity(sourceNamespace, sourceId, safe) {
  const existing = await SystemTask.findOne({ sourceNamespace, sourceId });
  if (!existing) return null;
  if (existing.erasedAt) return existing;
  if (existing.kind !== safe.kind || (existing.category && existing.category !== safe.category))
    throw taskError("task_native_identity_conflict");
  if (existing.resourceScope && safe.resourceScope && existing.resourceScope !== safe.resourceScope)
    throw new AppError(403, "errors.forbidden");
  return existing;
}
async function previouslyAppliedEvent(taskId, sourceNamespace, sourceEventId) {
  if (!sourceNamespace || !sourceEventId) return null;
  const duplicate = await TaskEvent.findOne({ sourceNamespace, sourceEventId }).lean();
  if (!duplicate) return null;
  if (String(duplicate.taskId) !== String(taskId)) throw taskError("task_event_identity_conflict");
  const task = await SystemTask.findById(taskId).lean();
  if (!task) throw new AppError(404, "errors.not_found");
  return task;
}
async function create(input = {}) {
  const catalog = kinds.get(input.kind);
  if (!catalog) throw new AppError(400, "errors.validation");
  const category = input.category || catalog.category;
  if (category !== catalog.category) throw new AppError(400, "errors.validation");
  const sourceNamespace = input.sourceNamespace ? safeIdentity(input.sourceNamespace, 120) : "";
  const sourceId = input.sourceId ? safeIdentity(input.sourceId, 200) : "";
  if (sourceNamespace && !/^[a-zA-Z0-9_.:/-]{1,120}$/.test(sourceNamespace))
    throw new AppError(400, "errors.validation");
  const source = cleanEnum(
    String(input.source || "system"),
    ["admin", "cron", "core-job", "host", "github", "worker", "system", "external"],
    "system"
  );
  const status = input.status || "queued";
  if (!state.isStatus(status)) throw new AppError(400, "errors.validation");
  const actorCandidate = input.actorId || input.actor || null;
  const actorId = actorCandidate ? objectId(actorCandidate) : null;
  if (actorCandidate && !actorId) throw new AppError(400, "errors.validation");
  const durable = input.durable === true;
  const safe = {
    kind: catalog.kind,
    category,
    title: redaction.safeText(input.title || input.titleKey || catalog.name || catalog.kind, 180),
    titleKey: redaction.safeText(input.titleKey, 120),
    titleParams: redaction.sanitizeMetadata(input.titleParams),
    source,
    sourceNamespace,
    sourceId,
    ...nativeFields(input),
    sourceVersion: safeCounter(input.sourceVersion),
    nativeStatus: redaction.safeText(input.nativeStatus || "", 80),
    outcome: redaction.safeText(input.outcome || "", 80),
    correlationId: input.correlationId ? safeIdentity(input.correlationId, 120) : "",
    requestId: redaction.safeText(input.requestId || "", 100),
    riskLevel: cleanEnum(input.riskLevel || catalog.riskLevel, ["low", "medium", "high", "critical"], "low"),
    priority: Number.isFinite(Number(input.priority)) ? Math.max(-100, Math.min(100, Number(input.priority))) : 0,
    resourceType: redaction.safeText(input.resource?.type || input.resourceType || "", 60),
    resourceId: redaction.safeText(input.resource?.id || input.resourceId || "", 200),
    resourceScope: redaction.safeText(input.resource?.scope || input.resourceScope || "", 120),
    parentTaskId: input.parentTaskId ? objectId(input.parentTaskId) : null,
    nodeId: redaction.safeText(input.nodeId || "", 160),
    engine: redaction.safeText(input.engine || "", 60),
    initiatorType: redaction.safeText(input.initiatorType || source, 40),
    capabilities: { ...catalog.capabilities, ...redaction.sanitizeMetadata(input.capabilities) },
    metadata: redaction.sanitizeMetadata(input.metadata),
    status,
    isTerminal: state.isTerminal(status, input.isTerminal),
    progress: null,
    progressCompleted: null,
    progressTotal: null,
    progressUnit: redaction.safeText(input.progressUnit || "", 40),
    progressMode: "indeterminate",
    queuedAt: input.queuedAt !== undefined ? dateValue(input.queuedAt) : status === "queued" ? new Date() : null,
    scheduledAt: input.scheduledAt !== undefined ? dateValue(input.scheduledAt) : null,
    startedAt: input.startedAt !== undefined ? dateValue(input.startedAt) : status === "running" ? new Date() : null,
    finishedAt:
      input.finishedAt !== undefined
        ? dateValue(input.finishedAt)
        : state.isTerminal(status, input.isTerminal)
          ? dateValue(input.occurredAt || new Date())
          : null,
    actor: actorId,
    lastSeenAt: new Date(),
    retentionClass: redaction.safeText(input.retentionClass || catalog.priority || "ordinary", 40)
  };
  const initialProgress = progressPatch(input);
  safe.progress = initialProgress.percent;
  safe.progressMode = initialProgress.mode;
  safe.progressCompleted = initialProgress.completed;
  safe.progressTotal = initialProgress.total;
  if (input.parentTaskId && !safe.parentTaskId) throw new AppError(400, "errors.validation");
  if (safe.parentTaskId) {
    const parent = await SystemTask.findById(safe.parentTaskId).select("resourceScope").lean();
    if (!parent) throw new AppError(404, "errors.not_found");
    if (parent.resourceScope && safe.resourceScope && parent.resourceScope !== safe.resourceScope)
      throw new AppError(403, "errors.forbidden");
  }
  if (sourceId && !sourceNamespace) throw new AppError(400, "errors.validation");
  if (sourceId) {
    const existing = await existingIdentity(sourceNamespace, sourceId, safe);
    if (existing) return { task: existing, created: false };
  }
  if (durable) await journal.append({ type: "task.intent", ...safe, durable: true });
  try {
    const doc = await SystemTask.create(safe);
    await recordEvent(doc._id, {
      type: "task.created",
      level: "info",
      nextStatus: status,
      safeMessage: "Task accepted",
      sourceNamespace: "system-task",
      sourceEventId: "task.created:" + String(doc._id)
    });
    await notify(doc._id, "created");
    return { task: doc, created: true };
  } catch (error) {
    if (error?.code === 11000 && sourceId) {
      const existing = await existingIdentity(sourceNamespace, sourceId, safe);
      if (existing) return { task: existing, created: false };
    }
    throw error;
  }
}

async function recordEvent(taskId, event = {}) {
  const id = assertTaskId(taskId);
  const sourceNamespace = event.sourceNamespace ? safeIdentity(event.sourceNamespace, 120) : "";
  const sourceEventId = event.sourceEventId ? safeIdentity(event.sourceEventId, 200) : "";
  const sourceFilter = sourceNamespace && sourceEventId ? { sourceNamespace, sourceEventId } : null;
  const duplicateEvent = async () => {
    if (!sourceFilter) return null;
    const duplicate = await TaskEvent.findOne(sourceFilter).lean();
    if (duplicate && String(duplicate.taskId) !== String(id)) throw taskError("task_event_identity_conflict");
    return duplicate;
  };
  const existingEvent = await duplicateEvent();
  if (existingEvent) return { event: existingEvent, duplicate: true };
  const type = /^[a-z][a-z0-9_.:-]{1,59}$/i.test(String(event.type || "")) ? String(event.type) : "task.event";
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    await SystemTask.updateOne(
      { _id: id, erasedAt: null, $or: [{ lastSourceSeq: { $exists: false } }, { lastSourceSeq: null }] },
      { $set: { lastSourceSeq: 0 } },
      { timestamps: false }
    );
    const counter = await SystemTask.findOneAndUpdate(
      { _id: id, erasedAt: null },
      { $inc: { lastSourceSeq: 1 } },
      { returnDocument: "after", timestamps: false }
    )
      .select("lastSourceSeq")
      .lean();
    if (!counter) throw new AppError(404, "errors.not_found");
    const seq = Number(counter.lastSourceSeq);
    const payload = {
      taskId: id,
      seq,
      sourceEventId,
      sourceNamespace,
      type,
      level: cleanEnum(event.level || "info", ["debug", "info", "warn", "error"], "info"),
      messageKey: redaction.safeText(event.messageKey || "", 120),
      safeParams: redaction.sanitizeMetadata(event.safeParams || {}),
      safeMessage: redaction.safeText(event.safeMessage || event.message || "", 1000),
      stage: redaction.safeText(event.stage || "", 120),
      previousStatus: redaction.safeText(event.previousStatus || "", 40),
      nextStatus: redaction.safeText(event.nextStatus || "", 40),
      occurredAt: event.occurredAt !== undefined ? dateValue(event.occurredAt) || new Date() : new Date(),
      receivedAt: new Date(),
      actorRef: redaction.safeText(event.actorRef || "", 120),
      nodeRef: redaction.safeText(event.nodeRef || "", 160),
      metadataSafe: redaction.sanitizeMetadata(event.metadataSafe || {})
    };
    try {
      const doc = await TaskEvent.create(payload);
      // A deletion may commit after the sequence was allocated but before
      // the event insert. Remove such late arrivals from the erased task.
      if ((await SystemTask.findById(id, "erasedAt").lean())?.erasedAt) {
        await TaskEvent.deleteOne({ _id: doc._id });
        return { event: null, duplicate: false, deleted: true };
      }
      if (JOURNALED_EVENTS.has(type)) await journal.supplemental.record(doc);
      return { event: doc, duplicate: false };
    } catch (error) {
      if (error?.code === 11000) {
        const duplicate = await duplicateEvent();
        if (duplicate) return { event: duplicate, duplicate: true };
        continue;
      }
      throw error;
    }
  }
  throw taskError("task_event_contention");
}

async function transition(taskId, nextStatus, input = {}, options = {}) {
  const returnMeta = options.returnMeta === true;
  const result = (task, applied, stale = false) => (returnMeta ? { task, applied, stale } : task);
  const id = assertTaskId(taskId);
  if (!state.isStatus(nextStatus)) throw new AppError(400, "errors.validation");
  const sourceNamespace = input.sourceNamespace ? safeIdentity(input.sourceNamespace, 120) : "";
  const sourceEventId = input.sourceEventId ? safeIdentity(input.sourceEventId, 200) : "";
  const duplicateTask = await previouslyAppliedEvent(id, sourceNamespace, sourceEventId);
  if (duplicateTask) return returnMeta ? { ...result(duplicateTask, true), duplicate: true } : duplicateTask;
  const authoritativeCorrection = input.authoritativeCorrection === true;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const current = await SystemTask.findById(id).lean();
    if (!current || current.erasedAt) throw new AppError(404, "errors.not_found");
    if (isSourceVersionStale(current, input.sourceVersion, { allowEqual: options.allowEqualSourceVersion === true }))
      return result(current, false, true);
    if (input.expectedFilter && !(await SystemTask.exists({ _id: id, ...input.expectedFilter })))
      return result(current, false, true);
    const decision = state.assertTransition(current.status, nextStatus, {
      authoritativeCorrection,
      observedBackup: input.observedBackup === true && current.sourceNamespace === "backup-host",
      fromTerminal: current.isTerminal === true || state.isTerminal(current.status),
      reason: redaction.safeText(input.correctionReason || "", 300)
    });
    if (!decision.changed) return result(current, false);
    const terminal = state.isTerminal(nextStatus, input.isTerminal);
    const sets = nativeFields(input);
    sets.status = nextStatus;
    sets.isTerminal = terminal;
    if (terminal) {
      sets.workerId = "";
      sets.runToken = "";
      sets.leaseUntil = null;
    }
    sets.outcome =
      input.outcome !== undefined
        ? redaction.safeText(input.outcome, 80)
        : terminal
          ? nextStatus
          : decision.correction
            ? ""
            : current.outcome || "";
    if (["progress", "progressCompleted", "progressTotal", "progressMode"].some(key => Object.hasOwn(input, key))) {
      const normalized = progressPatch(input, current);
      sets.progress = normalized.percent;
      sets.progressMode = normalized.mode;
      sets.progressCompleted = normalized.completed;
      sets.progressTotal = normalized.total;
    }
    sets.version = (Number(current.version) || 1) + 1;
    sets.lastSeenAt = new Date();
    if (input.queuedAt !== undefined) sets.queuedAt = dateValue(input.queuedAt);
    if (input.scheduledAt !== undefined) sets.scheduledAt = dateValue(input.scheduledAt);
    if (input.startedAt !== undefined) sets.startedAt = dateValue(input.startedAt);
    if (input.finishedAt !== undefined) sets.finishedAt = dateValue(input.finishedAt);
    if (nextStatus === "running" && input.startedAt === undefined) sets.startedAt = current.startedAt || new Date();
    if (["queued", "retrying"].includes(nextStatus) && input.queuedAt === undefined) sets.queuedAt = new Date();
    if (terminal && input.finishedAt === undefined)
      sets.finishedAt = input.occurredAt !== undefined ? dateValue(input.occurredAt) : new Date();
    else if (!terminal && (decision.correction || !current.isTerminal) && input.finishedAt === undefined)
      sets.finishedAt = null;
    if (input.durable === true) {
      const occurredAt = input.occurredAt !== undefined ? dateValue(input.occurredAt) || new Date() : new Date();
      await journal.append({
        type: "task.transition_intent",
        taskId: String(id),
        eventId: input.sourceEventId || String(id) + ":" + String(current.version || 1) + ":" + nextStatus,
        sourceEventId: input.sourceEventId || "",
        sourceNamespace: input.sourceNamespace || current.sourceNamespace || "system-task",
        sourceId: input.sourceId || current.sourceId || String(id),
        sourceVersion: input.sourceVersion ?? current.sourceVersion,
        status: nextStatus,
        nativeStatus: input.nativeStatus || current.nativeStatus,
        occurredAt: occurredAt.toISOString()
      });
    }
    const update = await SystemTask.updateOne(
      { _id: id, erasedAt: null, ...versionFilter(current), status: current.status, ...(input.expectedFilter || {}) },
      { $set: sets }
    );
    if (update.matchedCount !== 1) continue;
    const updated = await SystemTask.findById(id).lean();
    await recordEvent(id, {
      type: decision.correction ? "task.status_corrected" : "task.status_changed",
      level: ["failed", "blocked", "unknown", "timed_out"].includes(nextStatus) ? "warn" : "info",
      previousStatus: current.status,
      nextStatus,
      stage: input.stage,
      safeMessage: input.message || input.errorMessage || input.blockedReason || nextStatus,
      messageKey: input.messageKey,
      safeParams: input.correctionReason ? { reason: input.correctionReason } : {},
      sourceNamespace: input.sourceNamespace,
      sourceEventId: input.sourceEventId,
      occurredAt: input.occurredAt,
      nodeRef: input.nodeId,
      metadataSafe: input.metadata
    });
    await notify(id, "updated");
    return result(updated, true);
  }
  throw taskError("task_transition_contention");
}

async function update(taskId, patch = {}, event = {}, options = {}) {
  const returnMeta = options.returnMeta === true;
  const result = (task, applied, stale = false) => (returnMeta ? { task, applied, stale } : task);
  const id = assertTaskId(taskId);
  const sourceNamespace = event.sourceNamespace || patch.sourceNamespace;
  const sourceEventId = event.sourceEventId || patch.sourceEventId;
  const duplicateTask = await previouslyAppliedEvent(
    id,
    sourceNamespace ? safeIdentity(sourceNamespace, 120) : "",
    sourceEventId ? safeIdentity(sourceEventId, 200) : ""
  );
  if (duplicateTask) return result(duplicateTask, true);
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const current = await SystemTask.findById(id).lean();
    if (!current || current.erasedAt) throw new AppError(404, "errors.not_found");
    if (isSourceVersionStale(current, patch.sourceVersion, { allowEqual: options.allowEqualSourceVersion === true }))
      return result(current, false, true);
    const sets = nativeFields(patch);
    const currentTerminal = current.isTerminal === true || state.isTerminal(current.status);
    const desiredTerminal =
      typeof patch.isTerminal === "boolean" ? state.isTerminal(current.status, patch.isTerminal) : currentTerminal;
    const terminalityChanged = currentTerminal !== desiredTerminal;
    if (terminalityChanged && currentTerminal && patch.authoritativeCorrection !== true)
      throw taskError("task_terminal_immutable");
    if (terminalityChanged && currentTerminal && !redaction.safeText(patch.correctionReason || "", 300))
      throw taskError("task_terminal_immutable");
    if (typeof patch.isTerminal === "boolean") sets.isTerminal = desiredTerminal;
    if (terminalityChanged && desiredTerminal && !sets.finishedAt)
      sets.finishedAt = dateValue(patch.occurredAt) || new Date();
    if (
      terminalityChanged &&
      !desiredTerminal &&
      (patch.finishedAt === undefined || patch.finishedAt === null || patch.finishedAt === "")
    )
      sets.finishedAt = null;
    if (["progress", "progressCompleted", "progressTotal", "progressMode"].some(key => Object.hasOwn(patch, key))) {
      const normalized = progressPatch(patch, current);
      sets.progress = normalized.percent;
      sets.progressMode = normalized.mode;
      sets.progressCompleted = normalized.completed;
      sets.progressTotal = normalized.total;
    }
    sets.version = (Number(current.version) || 1) + 1;
    sets.lastSeenAt = new Date();
    const updateResult = await SystemTask.updateOne(
      { _id: id, erasedAt: null, ...versionFilter(current) },
      { $set: sets }
    );
    if (updateResult.matchedCount !== 1) continue;
    const updated = await SystemTask.findById(id).lean();
    if (event.type || event.message || event.stage || terminalityChanged) {
      const emittedEvent = terminalityChanged
        ? {
            ...event,
            type: "task.terminality_changed",
            previousStatus: current.status,
            nextStatus: current.status,
            safeMessage: desiredTerminal
              ? "Native observation marked task terminal"
              : "Authoritative correction cleared terminal marker",
            safeParams: {
              ...(event.safeParams || {}),
              isTerminal: desiredTerminal,
              reason: patch.correctionReason || ""
            }
          }
        : event;
      await recordEvent(id, {
        ...emittedEvent,
        stage: emittedEvent.stage || patch.stage,
        safeMessage: emittedEvent.safeMessage || emittedEvent.message || patch.message,
        sourceNamespace: emittedEvent.sourceNamespace || patch.sourceNamespace,
        sourceEventId: emittedEvent.sourceEventId || patch.sourceEventId
      });
    }
    await notify(id, "updated");
    return result(updated, true);
  }
  throw taskError("task_update_contention");
}
async function log(taskId, input = {}) {
  const task = await SystemTask.findById(assertTaskId(taskId)).lean();
  if (!task) throw new AppError(404, "errors.not_found");
  const { event } = await recordEvent(task._id, {
    type: input.type || "task.log",
    level: input.level,
    messageKey: input.code || input.messageKey,
    safeMessage: input.message || input.code || "",
    safeParams: input.params,
    stage: input.stage || task.stage,
    sourceNamespace: input.sourceNamespace || task.sourceNamespace,
    sourceEventId: input.sourceEventId,
    nodeRef: input.nodeId || task.nodeId,
    metadataSafe: input.metadata
  });
  await notify(task._id, "event");
  return event;
}
async function heartbeat(taskId, input = {}) {
  return update(
    taskId,
    { heartbeatAt: new Date(), lastSeenAt: new Date(), stale: false, ...input },
    { type: "task.heartbeat", level: "debug", stage: input.stage }
  );
}
async function updateProgress(taskId, progress, options = {}) {
  return update(
    taskId,
    { ...options, progress },
    { type: "task.progress", level: "debug", stage: options.stage, message: options.message }
  );
}
async function start(taskId, options = {}) {
  return transition(taskId, "running", { ...options, isTerminal: false, stage: options.stage || "running" });
}
async function block(taskId, options = {}) {
  return transition(taskId, "blocked", {
    ...options,
    isTerminal: options.isTerminal === true,
    blockedReason: options.blockedReason || options.message
  });
}
async function succeed(taskId, options = {}) {
  return transition(taskId, "success", { ...options, isTerminal: true, outcome: options.outcome || "success" });
}
async function fail(taskId, options = {}) {
  return transition(taskId, "failed", {
    ...options,
    isTerminal: true,
    outcome: options.outcome || "failed",
    errorCode: options.errorCode || "operation_failed"
  });
}
async function interrupt(taskId, options = {}) {
  return transition(taskId, "interrupted", {
    ...options,
    isTerminal: options.isTerminal === true,
    stale: options.stale !== false
  });
}
async function markUnknown(taskId, options = {}) {
  return transition(taskId, "unknown", { ...options, isTerminal: false, stale: true });
}
async function linkNative(taskId, input = {}, options = {}) {
  const returnMeta = options.returnMeta === true;
  const result = (task, linked) => (returnMeta ? { task, linked } : task);
  const id = assertTaskId(taskId);
  const namespace = safeIdentity(input.sourceNamespace, 120);
  const sourceId = safeIdentity(input.sourceId, 200);
  if (!/^[a-zA-Z0-9_.:/-]{1,120}$/.test(namespace)) throw new AppError(400, "errors.validation");
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const current = await SystemTask.findById(id).lean();
    if (!current || current.erasedAt) throw new AppError(404, "errors.not_found");
    if (current.sourceId && (current.sourceId !== sourceId || current.sourceNamespace !== namespace))
      throw taskError("task_native_identity_conflict");
    if (current.sourceId === sourceId && current.sourceNamespace === namespace) return result(current, false);
    const identityFilter = current.sourceId ? { sourceId: current.sourceId } : { sourceId: { $in: ["", null] } };
    const updated = await SystemTask.updateOne(
      { _id: id, erasedAt: null, ...versionFilter(current), ...identityFilter },
      {
        $set: {
          sourceNamespace: namespace,
          sourceId,
          source: cleanEnum(
            input.source || current.source || "external",
            ["admin", "cron", "core-job", "host", "github", "worker", "system", "external"],
            "external"
          ),
          sourceVersion: safeCounter(input.sourceVersion),
          nativeStatus: redaction.safeText(input.nativeStatus || "", 80),
          lastReconciledAt: null,
          version: (Number(current.version) || 1) + 1,
          lastSeenAt: new Date()
        }
      }
    );
    if (!updated.matchedCount) continue;
    const linked = await SystemTask.findById(id).lean();
    await recordEvent(id, {
      type: "task.native_linked",
      sourceNamespace: namespace,
      sourceEventId: input.sourceEventId,
      safeMessage: "Native task identity linked",
      metadataSafe: { sourceNamespace: namespace, sourceId }
    });
    await notify(id, "linked");
    return result(linked, true);
  }
  throw taskError("task_link_contention");
}
async function reconcile(taskId, observation, options = {}) {
  return require("./projector").apply(
    observation?.sourceNamespace || observation?.engine || "reconcile",
    { ...observation, linkTaskId: observation?.linkTaskId || String(assertTaskId(taskId)) },
    options
  );
}
async function upsertStep(taskId, stepKey, patch = {}) {
  const id = assertTaskId(taskId);
  if (!(await SystemTask.exists({ _id: id, erasedAt: null }))) throw new AppError(404, "errors.not_found");
  const key = safeIdentity(stepKey, 120);
  const attempt = Math.max(1, Number(patch.attempt) || 1);
  const set = {
    ordinal: Number.isFinite(Number(patch.ordinal)) ? Math.max(0, Number(patch.ordinal)) : 0,
    titleKey: redaction.safeText(patch.titleKey || key, 120),
    status: cleanEnum(
      patch.status || "pending",
      ["pending", "running", "success", "failed", "skipped", "blocked"],
      "pending"
    ),
    weight: Number.isFinite(Number(patch.weight)) ? Math.max(0, Number(patch.weight)) : null,
    progress: Number.isFinite(Number(patch.progress)) ? Math.max(0, Math.min(100, Number(patch.progress))) : null,
    startedAt: patch.startedAt ? new Date(patch.startedAt) : null,
    finishedAt: patch.finishedAt ? new Date(patch.finishedAt) : null,
    durationMs: Number.isFinite(Number(patch.durationMs)) ? Math.max(0, Number(patch.durationMs)) : null,
    nativeRef: redaction.safeText(patch.nativeRef || "", 200),
    errorCode: /^[a-zA-Z0-9_.:-]{1,120}$/.test(String(patch.errorCode || "")) ? String(patch.errorCode) : "",
    attempt
  };
  const step = await TaskStep.findOneAndUpdate(
    { taskId: id, stepKey: key, attempt },
    { $set: set, $setOnInsert: { taskId: id, stepKey: key, attempt } },
    { upsert: true, returnDocument: "after", runValidators: true }
  );
  try {
    const event = await recordEvent(id, {
      type: "task.step." + set.status,
      level: set.status === "failed" ? "error" : "info",
      stage: key,
      safeMessage: set.status,
      metadataSafe: { stepKey: key, attempt }
    });
    if (event.deleted) await TaskStep.deleteOne({ _id: step._id });
  } catch (error) {
    if ((await SystemTask.findById(id, "erasedAt").lean())?.erasedAt) await TaskStep.deleteOne({ _id: step._id });
    throw error;
  }
  await notify(id, "step");
  return step;
}
async function startStep(taskId, stepKey, options = {}) {
  return upsertStep(taskId, stepKey, { ...options, status: "running", startedAt: new Date() });
}
async function completeStep(taskId, stepKey, options = {}) {
  return upsertStep(taskId, stepKey, { ...options, status: "success", finishedAt: new Date() });
}
async function failStep(taskId, stepKey, options = {}) {
  return upsertStep(taskId, stepKey, { ...options, status: "failed", finishedAt: new Date() });
}
async function attachChild(parentTaskId, childTaskId) {
  const parentId = assertTaskId(parentTaskId);
  const childId = assertTaskId(childTaskId);
  return require("../operationLock").run(
    "task-dependency-graph",
    async guard => {
      guard.assert();
      const parent = await SystemTask.findById(parentId).lean();
      if (!parent) throw new AppError(404, "errors.not_found");
      if (String(parentId) === String(childId)) throw taskError("task_dependency_cycle", 400);
      const child = await SystemTask.findById(childId).lean();
      if (!child) throw new AppError(404, "errors.not_found");
      if (parent.resourceScope && child.resourceScope && parent.resourceScope !== child.resourceScope)
        throw new AppError(403, "errors.forbidden");
      if (child.parentTaskId && String(child.parentTaskId) !== String(parentId))
        throw taskError("task_parent_conflict");
      if (child.parentTaskId && String(child.parentTaskId) === String(parentId)) return true;

      const visited = new Set();
      let ancestor = parent;
      let depth = 0;
      while (ancestor?.parentTaskId) {
        if (depth++ >= 100) throw taskError("task_dependency_graph_limit", 400);
        const ancestorId = String(ancestor.parentTaskId);
        if (ancestorId === String(childId)) throw taskError("task_dependency_cycle", 400);
        if (visited.has(ancestorId)) throw taskError("task_dependency_cycle", 400);
        visited.add(ancestorId);
        ancestor = await SystemTask.findById(ancestorId).select("parentTaskId").lean();
        if (!ancestor) throw taskError("task_relation_parent_missing", 409);
      }

      guard.assert();
      const result = await SystemTask.updateOne(
        { _id: childId, ...versionFilter(child), parentTaskId: child.parentTaskId || null },
        { $set: { parentTaskId: parentId, version: (Number(child.version) || 1) + 1 } }
      );
      if (!result.matchedCount) throw taskError("task_relation_contention");
      await recordEvent(parentId, {
        type: "task.child_attached",
        safeMessage: "Child task attached",
        metadataSafe: { childTaskId: String(childId) }
      });
      await recordEvent(childId, {
        type: "task.parent_attached",
        safeMessage: "Parent task attached",
        metadataSafe: { parentTaskId: String(parentId) }
      });
      await notify(parentId, "relation");
      await notify(childId, "relation");
      return true;
    },
    { key: "task-dependency-graph", busyMessage: "errors.task_relation_busy" }
  );
}
async function notify(taskId, change) {
  try {
    const id = String(taskId);
    require("../realtimeCluster")
      .publish("task-center-changed", { taskId: id, change: String(change || "updated") })
      .catch(() => {});
    await require("./index").notifyLocal(id, change);
  } catch {}
}

module.exports = {
  create,
  transition,
  update,
  log,
  recordEvent,
  heartbeat,
  upsertStep,
  startStep,
  completeStep,
  failStep,
  attachChild,
  linkNative,
  assertTaskId,
  safeIdentity,
  isSourceVersionStale,
  nativeFields,
  notify,
  taskError
};
