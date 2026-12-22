"use strict";
const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const TaskEvent = require("../../models/TaskEvent");
const TaskStep = require("../../models/TaskStep");
const restoreReview = require("./restoreReview");
const CronRun = require("../../models/CronRun");
const AppError = require("../appError");
const access = require("./access");
const redaction = require("./redaction");
const state = require("./stateMachine");
const pagination = require("./pagination");
const dependencies = require("./dependencies");
const locks = require("./locks");
const coverage = require("./coverage");
const analytics = require("./analytics");
const reconcile = require("./reconcile");
const settings = require("./settings");
const journal = require("./journal");
const liveChecks = require("./liveChecks");
const { DEFAULT_GRACE_MS } = require("./stuckDetector");
const PAGE_MAX = 100;
const pendingStatuses = ["queued", "waiting", "retrying"];
const monitoredStatuses = ["running", "blocked", "rolling_back", ...pendingStatuses];
function metricFilters(now = Date.now()) {
  const open = { isTerminal: { $ne: true } };
  const cutoff = new Date(now - DEFAULT_GRACE_MS);
  const recent = new Date(now - 86400000);
  return {
    running: { ...open, status: "running" },
    queued: { ...open, status: { $in: pendingStatuses } },
    blocked: { ...open, status: "blocked" },
    stale: {
      ...open,
      $or: [
        { stale: true },
        {
          status: { $in: monitoredStatuses },
          $and: [
            { $or: [{ heartbeatAt: null }, { heartbeatAt: { $lte: cutoff } }] },
            { $or: [{ lastSeenAt: { $lte: cutoff } }, { lastSeenAt: null, updatedAt: { $lte: cutoff } }] }
          ]
        }
      ]
    },
    failed24h: {
      status: "failed",
      $or: [{ finishedAt: { $gte: recent } }, { finishedAt: null, createdAt: { $gte: recent } }]
    }
  };
}
function pickList(value, allowed, { maximum = 20, maxLength = 60 } = {}) {
  if (value == null || value === "") return [];
  const items = Array.isArray(value) ? value : String(value).split(",");
  if (
    items.length > maximum ||
    items.some(item => typeof item !== "string" || item.length > maxLength || !allowed.includes(item))
  )
    throw new AppError(400, "errors.validation");
  return [...new Set(items)];
}
function dateValue(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 40 || !Number.isFinite(Date.parse(value)))
    throw new AppError(400, "errors.validation");
  return new Date(value);
}
function objectId(value) {
  if (!mongoose.Types.ObjectId.isValid(String(value || ""))) throw new AppError(400, "errors.validation");
  return new mongoose.Types.ObjectId(String(value));
}
function combine(...parts) {
  return { $and: parts.filter(item => item && Object.keys(item).length) };
}
const githubRunFilter = {
  $or: [{ sourceNamespace: "github-actions" }, { sourceNamespace: { $in: ["", null] }, kind: "github.workflow.run" }]
};
function isGithubRun(task) {
  return task.sourceNamespace === "github-actions" || (!task.sourceNamespace && task.kind === "github.workflow.run");
}
function filterTask({ user, query = {} }) {
  if (!access.canRead(user)) throw new AppError(403, "errors.forbidden");
  const filter = {};
  const statuses = pickList(query.status, state.STATUSES);
  const categories = pickList(
    query.category,
    ["backup", "update", "database", "infrastructure", "storage", "security", "application", "other"],
    { maximum: 8, maxLength: 30 }
  );
  const sources = pickList(
    query.source,
    ["admin", "cron", "core-job", "host", "github", "worker", "system", "external"],
    { maximum: 8, maxLength: 20 }
  );
  const kinds =
    query.kind == null || query.kind === ""
      ? []
      : Array.isArray(query.kind)
        ? query.kind
        : String(query.kind).split(",");
  if (kinds.length > 20 || kinds.some(kind => typeof kind !== "string" || !/^[a-z][a-z0-9_.:-]{1,119}$/.test(kind)))
    throw new AppError(400, "errors.validation");
  if (statuses.length) filter.status = { $in: statuses };
  if (categories.length) {
    const branches = [];
    if (categories.includes("other") && !categories.includes("backup")) {
      const selected = categories.filter(category => category !== "other");
      if (selected.length) branches.push({ category: { $in: selected } });
      branches.push({ category: "other", kind: { $ne: "backup_import" } });
    } else branches.push({ category: { $in: categories } });
    // Include pre-registration backup-import rows when filtering by backup.
    if (categories.includes("backup")) branches.push({ kind: "backup_import", category: { $in: ["", null, "other"] } });
    if (branches.length === 1 && !branches[0].kind) filter.category = branches[0].category;
    else filter.$and = [{ $or: branches }];
  }
  if (sources.length) filter.source = { $in: sources };
  if (kinds.length) filter.kind = { $in: [...new Set(kinds)] };
  if (query.riskLevel) {
    const values = pickList(query.riskLevel, ["low", "medium", "high", "critical"], { maximum: 4, maxLength: 10 });
    filter.riskLevel = { $in: values };
  }
  if (query.nodeId !== undefined) {
    if (typeof query.nodeId !== "string" || query.nodeId.length > 160 || /[\u0000-\u001f]/.test(query.nodeId))
      throw new AppError(400, "errors.validation");
    filter.nodeId = query.nodeId;
  }
  if (query.actorId !== undefined) {
    if (!require("../adminPermissions").can(user, "users.read")) throw new AppError(403, "errors.forbidden");
    filter.actor = objectId(query.actorId);
  }
  if (query.parentTaskId !== undefined) filter.parentTaskId = objectId(query.parentTaskId);
  if (query.correlationId !== undefined) {
    if (typeof query.correlationId !== "string" || query.correlationId.length > 120)
      throw new AppError(400, "errors.validation");
    filter.correlationId = query.correlationId;
  }
  const from = dateValue(query.from),
    to = dateValue(query.to);
  if (from || to) {
    const upper = to || new Date();
    const lower = from || new Date(upper.getTime() - 90 * 86400000);
    if (lower > upper || upper.getTime() - lower.getTime() > 90 * 86400000)
      throw new AppError(400, "errors.validation");
    filter.createdAt = { $gte: lower, $lte: upper };
  }
  if (query.archived !== undefined && !/^(true|false)$/.test(String(query.archived)))
    throw new AppError(400, "errors.validation");
  if (String(query.archived) === "true") {
    filter.$and ||= [];
    filter.$and.push({ $or: [{ archivedAt: { $ne: null } }, { "_trash.id": { $exists: true } }] });
  } else {
    filter.archivedAt = null;
    filter._trash = { $exists: false };
  }
  if (query.taskGroup !== undefined) {
    if (!["github", "system"].includes(query.taskGroup)) throw new AppError(400, "errors.validation");
    filter.$and ||= [];
    filter.$and.push(query.taskGroup === "github" ? githubRunFilter : { $nor: githubRunFilter.$or });
  }
  if (query.q !== undefined) {
    const q = String(query.q);
    if (q.length < 2 || q.length > 80 || /[\u0000-\u001f]/.test(q)) throw new AppError(400, "errors.validation");
    const alternatives = [{ sourceId: q }, { correlationId: q }];
    if (mongoose.Types.ObjectId.isValid(q)) alternatives.push({ _id: new mongoose.Types.ObjectId(q) });
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    alternatives.push({ kind: new RegExp("^" + escaped, "i") });
    filter.$and ||= [];
    filter.$and.push({ $or: alternatives });
  }
  const scope = access.queryScope(user);
  const metric = query.metric;
  // Bind the cursor to the selected window, not to a changing clock value.
  const fingerprint = pagination.filterFingerprint({
    filter,
    scope,
    metric,
    user: String(user?._id || user?.id || user?.role || "")
  });
  if (metric === undefined) return { filter, scope, fingerprint };
  const windows = metricFilters();
  if (typeof metric !== "string" || !Object.hasOwn(windows, metric) || String(query.archived) === "true")
    throw new AppError(400, "errors.validation");
  return { filter: combine(filter, windows[metric]), scope, fingerprint };
}
function serialized(doc, user) {
  const result = redaction.serializeTask(doc, { includeActor: require("../adminPermissions").can(user, "users.read") });
  delete result.metadata.ciSnapshot;
  result.category = require("./kinds").categoryForTask(result);
  result.isTerminal = doc.isTerminal === true || state.isTerminal(result.status);
  if (!result.isTerminal && monitoredStatuses.includes(doc.status)) {
    const last = Math.max(+new Date(doc.heartbeatAt || 0), +new Date(doc.lastSeenAt || doc.updatedAt || 0));
    if (last && last <= Date.now() - DEFAULT_GRACE_MS) result.stale = true;
  }
  const githubActions =
    doc.sourceNamespace === "github-actions" &&
    doc.kind === "github.workflow.run" &&
    !doc._trash &&
    doc.archivedAt == null &&
    access.canActOnGithub(user);
  const controls = require("./nativeActions").control(doc, user);
  result.capabilities = {
    ...(result.capabilities || {}),
    archive:
      !doc._trash &&
      doc.archivedAt == null &&
      result.status === "failed" &&
      Boolean(result.finishedAt) &&
      require("../adminPermissions").can(user, "system.write") &&
      require("../adminPermissions").can(user, "trash.write"),
    manage: access.canAct(user),
    reasons:
      doc.sourceNamespace === "github-actions"
        ? {
            cancel: githubActions ? "native_source_guard" : "native_unavailable",
            retry: githubActions ? "native_source_guard" : "native_unavailable"
          }
        : controls.reasons,
    stopping: !result.isTerminal && Boolean(doc.cancelRequestedAt || doc.nativeStatus === "stopping"),
    delete: access.canDelete(user),
    cancel: controls.cancel || (githubActions && !result.isTerminal && doc.capabilities?.cancel === true),
    retry:
      controls.retry ||
      (githubActions &&
        result.isTerminal &&
        doc.capabilities?.retry === true &&
        !doc.githubRerunSuperseded &&
        !(doc.githubRerunWatchUntil && new Date(doc.githubRerunWatchUntil).getTime() > Date.now())),
    resume: false,
    viewLogs: access.canReadLogs(user, doc)
  };
  return result;
}
async function list({ user, query = {} } = {}) {
  const { filter, scope, fingerprint } = filterTask({ user, query });
  const limit = pagination.pageLimit(query.limit, 50, PAGE_MAX);
  const cursor = pagination.decodeCursor(query.cursor, { filterHash: fingerprint });
  const cursorFilter = pagination.cursorQuery(cursor, "createdAt");
  const selected = query.selected == null ? null : String(query.selected).split(",");
  if (selected && (selected.length > 50 || selected.some(id => !/^[a-f0-9]{24}$/i.test(id))))
    throw new AppError(400, "errors.validation");
  const [rows, selectedRows, liveItems] = await Promise.all([
    SystemTask.find(combine(scope, filter, cursorFilter))
      .select("+_trash")
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate("actor", "name email")
      .lean(),
    selected
      ? SystemTask.find(combine(scope, filter, { _id: { $in: selected } }))
          .select("+_trash")
          .lean()
      : [],
    !cursor &&
    query.live === "true" &&
    query.status === "running" &&
    query.taskGroup !== "github" &&
    (query.metric === undefined || query.metric === "running")
      ? liveChecks.list(user, query.metric ? PAGE_MAX : limit)
      : []
  ]);
  const items = rows
    .slice(0, limit)
    .filter(row => access.canReadTask(user, row))
    .map(row => serialized(row, user));
  const nextCursor = rows.length > limit ? pagination.makeCursor(rows[limit - 1], fingerprint, "createdAt") : null;
  return {
    items,
    ...(liveItems.length && { liveItems }),
    nextCursor,
    limit,
    filterHash: fingerprint,
    ...(selected
      ? {
          archiveEligible: selectedRows
            .filter(row => access.canReadTask(user, row) && serialized(row, user).capabilities.archive)
            .map(row => String(row._id)),
          deleteEligible: access.canDelete(user)
            ? selectedRows.filter(row => access.canReadTask(user, row)).map(row => String(row._id))
            : []
        }
      : {})
  };
}
async function summary({ user } = {}) {
  if (!access.canRead(user)) throw new AppError(403, "errors.forbidden");
  const scope = combine(access.queryScope(user), { archivedAt: null, _trash: { $exists: false } });
  const windows = metricFilters();
  const facets = { grouped: [{ $group: { _id: "$status", count: { $sum: 1 } } }] };
  for (const [name, match] of Object.entries({
    ...windows,
    active: {
      isTerminal: { $ne: true },
      status: { $nin: ["success", "partial_success", "rolled_back", "failed", "cancelled", "skipped"] }
    }
  }))
    facets[name] = [{ $match: match }, { $count: "count" }];
  const canSeeSystemTelemetry = require("../adminPermissions").can(user, "system.read");
  const canSeeCron = require("../adminPermissions").can(user, "cron.read");
  const [[totals], cron, reconciliation, restoreNotice, journalStatus, liveCount] = await Promise.all([
    SystemTask.aggregate([{ $match: scope }, { $facet: facets }]),
    canSeeCron ? CronRun.countDocuments({ status: "running" }).catch(() => 0) : Promise.resolve(null),
    canSeeSystemTelemetry ? reconcile.status().catch(() => ({ adapters: [] })) : Promise.resolve(null),
    restoreReview.notice(),
    canSeeSystemTelemetry ? journal.supplemental.status() : null,
    liveChecks.count(user)
  ]);
  const counts = Object.fromEntries(state.STATUSES.map(status => [status, 0]));
  for (const row of totals.grouped) if (Object.hasOwn(counts, row._id)) counts[row._id] = row.count;
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const count = key => totals[key][0]?.count || 0;
  return {
    checkedAt: new Date().toISOString(),
    total,
    counts,
    liveRunning: liveCount,
    active: count("active") + liveCount,
    running: count("running") + liveCount,
    queued: count("queued"),
    blocked: count("blocked"),
    stale: count("stale"),
    failed24h: count("failed24h"),
    restoreReviewRequired: restoreReview.pending(restoreNotice),
    recoveryDispatch: await require("../recoveryDispatch").summary(restoreNotice, user),
    restoreReview: restoreReview.checklist(
      restoreNotice,
      (reconciliation?.adapters || []).map(item => ({ ...item.checkpoint, _id: item.id })),
      user
    ),
    cronRunning: cron,
    telemetry: canSeeSystemTelemetry
      ? {
          journal: journalStatus,
          adapters: (reconciliation?.adapters || []).map(item => ({
            id: item.id,
            available: item.available,
            availability: item.process?.availability || item.checkpoint?.availability || "unknown",
            reason: item.process?.reason || item.checkpoint?.lastErrorCode || item.health?.reason || "",
            lastSuccessAt: item.checkpoint?.lastSuccessAt || null,
            recordsRejected: item.checkpoint?.recordsRejected || 0
          }))
        }
      : { restricted: true }
  };
}
async function getVisibleTask({ user, id, includeActor = false }) {
  const query = SystemTask.findById(objectId(id)).select("+_trash");
  if (includeActor) query.populate("actor", "name email");
  const task = await query.lean();
  if (!access.canReadTask(user, task)) throw new AppError(404, "errors.not_found");
  return task;
}
async function get({ user, id, nativeProgress = false, preview = false }) {
  let task;
  try {
    task = await getVisibleTask({ user, id, includeActor: !preview });
  } catch (error) {
    if (error.statusCode !== 404) throw error;
    const liveTask = await liveChecks.get(user, id);
    if (!liveTask) throw error;
    return { task: liveTask };
  }
  if (preview) return { task: serialized(task, user) };
  const github = nativeProgress && task.sourceNamespace === "github-actions" && require("./adapters/githubActions");
  const shouldReadExact =
    github &&
    !task._trash &&
    task.archivedAt == null &&
    access.canActOnGithub(user) &&
    ["failed", "cancelled", "running", "queued", "waiting"].includes(task.status) &&
    !task.capabilities?.cancel &&
    !task.capabilities?.retry;
  const [eventCount, stepsCount, lock, ciProgress, exact] = await Promise.all([
    access.canReadLogs(user, task) ? TaskEvent.countDocuments({ taskId: task._id }) : Promise.resolve(null),
    access.canReadLogs(user, task) ? TaskStep.countDocuments({ taskId: task._id }) : Promise.resolve(null),
    permissionsForLocks(user)
      ? locks.inspectTaskLock(task).catch(() => ({ unavailable: true }))
      : Promise.resolve(null),
    github
      ? github.jobProgress(task, { includeErrors: access.canReadLogs(user, task) }).catch(() => ({ unavailable: true }))
      : null,
    shouldReadExact ? github.get(task.sourceId).catch(() => null) : null
  ]);
  const observed =
    exact && exact.metadata.sha === task.metadata?.sha && exact.status === task.status
      ? { ...task, capabilities: exact.capabilities }
      : task;
  const result = serialized(observed, user);
  if (ciProgress?.progress) {
    const { percent, mode, completed, total } = ciProgress.progress;
    result.progress = percent;
    result.progressMode = mode;
    result.progressCompleted = completed;
    result.progressTotal = total;
    result.progressUnit = ciProgress.unit;
    result.startedAt = ciProgress.startedAt || result.startedAt;
    result.metadata.ciCurrentStep = ciProgress.currentStep;
    result.metadata.ciEstimatedAt = ciProgress.estimatedAt;
  }
  return { task: result, eventCount, stepsCount, lock, ...(ciProgress && { ciProgress }) };
}
function permissionsForLocks(user) {
  const p = require("../adminPermissions");
  return p.can(user, "system.read");
}
async function events({ user, id, query = {} }) {
  const task = await SystemTask.findById(objectId(id)).lean();
  if (!task || !access.canReadTask(user, task)) throw new AppError(404, "errors.not_found");
  if (!access.canReadLogs(user, task)) throw new AppError(403, "errors.forbidden");
  const limit = pagination.pageLimit(query.limit, 50, 100);
  let cursor = null;
  if (query.cursor !== undefined) {
    if (!/^[1-9][0-9]{0,12}$/.test(String(query.cursor))) throw new AppError(400, "errors.validation");
    cursor = Number(query.cursor);
  }
  const rows = await TaskEvent.find({ taskId: task._id, ...(cursor ? { seq: { $lt: cursor } } : {}) })
    .sort({ seq: -1 })
    .limit(limit + 1)
    .lean();
  const items = rows.slice(0, limit).map(item => ({
    id: String(item._id),
    seq: item.seq,
    type: item.type,
    level: item.level,
    messageKey: item.messageKey,
    message: redaction.safeText(item.safeMessage, 1000),
    stage: redaction.safeText(item.stage, 120),
    previousStatus: item.previousStatus,
    nextStatus: item.nextStatus,
    occurredAt: item.occurredAt,
    receivedAt: item.receivedAt,
    nodeRef: item.nodeRef,
    metadata: redaction.sanitizeMetadata(item.metadataSafe)
  }));
  return { items, nextCursor: rows.length > limit ? String(rows[limit - 1].seq) : null };
}
async function steps({ user, id, query = {} }) {
  const task = await SystemTask.findById(objectId(id)).lean();
  if (!task || !access.canReadTask(user, task)) throw new AppError(404, "errors.not_found");
  if (!access.canReadLogs(user, task)) throw new AppError(403, "errors.forbidden");
  const limit = pagination.pageLimit(query.limit, 100, 100);
  const rows = await TaskStep.find({ taskId: task._id }).sort({ ordinal: 1, createdAt: 1 }).limit(limit).lean();
  return {
    items: rows.map(step => ({
      id: String(step._id),
      stepKey: step.stepKey,
      ordinal: step.ordinal,
      titleKey: step.titleKey,
      status: step.status,
      weight: step.weight,
      progress: step.progress,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
      durationMs: step.durationMs,
      nativeRef: step.nativeRef,
      errorCode: step.errorCode,
      attempt: step.attempt
    }))
  };
}
async function relations({ user, id }) {
  const task = await getVisibleTask({ user, id });
  const scope = access.queryScope(user);
  const graph = await dependencies.relations(task._id, { scope });
  const ids = [...new Set([graph.parent, ...graph.children, ...graph.dependencies].filter(Boolean))].map(objectId);
  const key = isGithubRun(task) && /^([1-9]\d{0,19}):([1-9]\d{0,19}):[1-9]\d{0,5}$/.exec(task.sourceId || "");
  const fields = "_id kind category title status parentTaskId sourceNamespace sourceId actor deletedAt";
  const [rows, attemptRows] = await Promise.all([
    SystemTask.find(combine(scope, { _id: { $in: ids } }))
      .select(fields)
      .lean(),
    key
      ? SystemTask.find(
          combine(scope, githubRunFilter, {
            sourceId: new RegExp("^" + key[1] + ":" + key[2] + ":[1-9]\\d{0,5}$"),
            _id: { $ne: task._id }
          })
        )
          .select(fields)
          .sort({ sourceId: 1, _id: 1 })
          .limit(dependencies.MAX_NODES + 1)
          .lean()
      : []
  ]);
  const link = row => ({
    id: String(row._id),
    kind: row.kind,
    category: row.category,
    title: redaction.safeText(row.title, 180),
    status: row.status,
    parentTaskId: row.parentTaskId && String(row.parentTaskId) === String(task._id) ? String(task._id) : null
  });
  const visible = new Map(rows.filter(row => access.canReadTask(user, row)).map(row => [String(row._id), link(row)]));
  const attempts = new Map();
  for (const row of attemptRows.slice(0, dependencies.MAX_NODES)) {
    if (!access.canReadTask(user, row)) continue;
    const attempt = Number(row.sourceId.split(":")[2]);
    if (attempt === Number(task.sourceId.split(":")[2]) || attempts.has(attempt)) continue;
    attempts.set(attempt, { ...link(row), attempt });
  }
  return {
    parent: visible.get(graph.parent) || null,
    children: graph.children.map(id => visible.get(id)).filter(Boolean),
    dependencies: graph.dependencies.map(id => visible.get(id)).filter(Boolean),
    ...(key && { attempts: [...attempts.values()].sort((a, b) => a.attempt - b.attempt) }),
    truncated: graph.truncated || attemptRows.length > dependencies.MAX_NODES
  };
}
async function diagnostics({ user, id }) {
  if (!access.canDiagnostics(user)) throw new AppError(403, "errors.forbidden");
  const task = await SystemTask.findById(objectId(id)).lean();
  if (!task || !access.canReadTask(user, task)) throw new AppError(404, "errors.not_found");
  const [timeline, stepRows] = await Promise.all([
    access.canReadLogs(user, task)
      ? events({ user, id: String(task._id), query: { limit: "100" } })
      : Promise.resolve({ items: [], nextCursor: null }),
    access.canReadLogs(user, task)
      ? TaskStep.find({ taskId: task._id }).sort({ ordinal: 1 }).limit(100).lean()
      : Promise.resolve([])
  ]);
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    task: serialized(task, user),
    events: timeline.items,
    steps: stepRows.map(step => ({
      stepKey: step.stepKey,
      ordinal: step.ordinal,
      status: step.status,
      progress: step.progress,
      startedAt: step.startedAt,
      finishedAt: step.finishedAt,
      errorCode: step.errorCode
    })),
    truncated: Boolean(timeline.nextCursor),
    journal: journal.status(),
    note: "This bounded JSON diagnostic contains only Task Center projection data; native logs and artifacts are not collected."
  };
}
async function coverageSummary({ user }) {
  if (!access.canCoverage(user)) throw new AppError(403, "errors.forbidden");
  return coverage.publicSummary();
}
async function locksSummary({ user, query = {} }) {
  if (!require("../adminPermissions").can(user, "system.read")) throw new AppError(403, "errors.forbidden");
  return locks.inspect({ limit: pagination.pageLimit(query.limit, 50, 100), activeOnly: query.activeOnly !== "false" });
}
async function analyticsSummary({ user, query = {} }) {
  if (!access.canRead(user)) throw new AppError(403, "errors.forbidden");
  const range = analytics.validateRange(query);
  return analytics.summarize({
    from: range.start.toISOString(),
    to: range.end.toISOString(),
    filter: access.queryScope(user)
  });
}
async function stuck({ user, query = {} }) {
  if (!access.canRead(user)) throw new AppError(403, "errors.forbidden");
  const candidateRows = await require("./stuckDetector").scan({
    filter: access.queryScope(user),
    limit: pagination.pageLimit(query.limit, 50, 100)
  });
  return {
    checkedAt: new Date().toISOString(),
    items: candidateRows.filter(item => access.canReadTask(user, item)),
    actionTaken: false,
    note: "Read-only detector; no retry, cancellation, kill, unlock, or other native action is performed."
  };
}
module.exports = {
  list,
  summary,
  get,
  getVisibleTask,
  events,
  steps,
  relations,
  diagnostics,
  coverageSummary,
  locksSummary,
  analyticsSummary,
  stuck,
  filterTask,
  serialized,
  settings
};
