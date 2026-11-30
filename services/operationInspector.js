"use strict";
const mongoose = require("mongoose"),
  permissions = require("./adminPermissions"),
  AppError = require("./appError");
const types = {
  audit: {
    grant: "audit.read",
    model: "AuditLog",
    title: "action",
    fields: "action resource target requestId createdAt"
  },
  incident: {
    grant: "incidents.read",
    model: "Incident",
    title: "title",
    fields:
      "title status severity module code host releaseSha count firstSeenAt lastSeenAt resolvedAt episode createdAt updatedAt"
  },
  task: {
    grant: "system.read",
    model: "SystemTask",
    title: "title",
    fields:
      "title kind status progress requestId message workerId leaseUntil startedAt finishedAt createdAt updatedAt metadata"
  },
  job: {
    grant: "jobs.read",
    model: "CoreJob",
    title: "name",
    fields:
      "name status attempts maxAttempts runAt requestId lastError workerId leaseUntil payload.requestId finishedAt createdAt updatedAt"
  },
  repair: {
    grant: "repair.read",
    model: "RepairRun",
    title: "tool",
    fields:
      "tool status stage progress taskId sourceSha plan.host events error startedAt finishedAt createdAt updatedAt"
  },
  attempt: {
    grant: "incidents.read",
    model: "IncidentAttempt",
    title: "runbook",
    fields:
      "incident episode runbook automatic status task error expiresAt lastHeartbeatAt startedAt finishedAt createdAt updatedAt"
  },
  user: { grant: "users.read", model: "User", title: "name", fields: "name email status createdAt updatedAt" },
  backup: { grant: "backups.read" }
};
function allowed(req, type) {
  const d = Object.hasOwn(types, type) ? types[type] : null;
  return d && permissions.can(req.user, d.grant);
}
function authorize(req, type) {
  if (!Object.hasOwn(types, type)) throw new AppError(404, "errors.not_found");
  if (!allowed(req, type)) throw new AppError(403, "errors.forbidden");
  return types[type];
}
function Model(type) {
  return require("../models/" + types[type].model);
}
const knownLinks = {
  incidentId: "incident",
  incident: "incident",
  jobId: "job",
  runId: "repair",
  taskId: "task",
  task: "task",
  backupId: "backup"
};
function links(req, row) {
  const values = { ...row.metadata, incident: row.incident, task: row.task, taskId: row.taskId },
    result = [];
  for (const [key, type] of Object.entries(knownLinks))
    if (values[key] && allowed(req, type)) {
      const id = String(values[key]);
      if (type === "backup" ? require("./backupFormat").safeBackupId(id) : mongoose.isObjectIdOrHexString(id))
        result.push({ type, id });
    }
  return result.filter((x, n, all) => all.findIndex(y => y.type === x.type && y.id === x.id) === n);
}
function safe(req, type, row) {
  const { metadata, plan, payload, requestId: rawRequestId, events, error, lastError, message, ...out } = row;
  const clean = value =>
    require("./auditSanitizer")
      .sanitize(String(value || ""))
      .replace(/https?:\/\/[^\s<>]+/gi, "[URL]")
      .replace(/[\r\n]+/g, " ")
      .slice(0, 500);
  const requestId = String(rawRequestId || metadata?.requestId || payload?.requestId || "");
  const relatedTypes = (
    type === "incident"
      ? ["attempt", "task"]
      : type === "task"
        ? ["repair"]
        : ["repair", "job", "backup"].includes(type)
          ? ["task"]
          : []
  ).filter(target => allowed(req, target));
  if (requestId && allowed(req, "audit")) relatedTypes.push("audit");
  const nextAction = ["unknown"].includes(row.status)
    ? "verify_outcome"
    : ["running", "queued", "observing", "retry"].includes(row.status)
      ? "wait"
      : ["failed", "partial", "blocked"].includes(row.status)
        ? "review_error"
        : row.status === "preview"
          ? "review_preview"
          : "review_result";
  return {
    type,
    id: String(row._id || row.id),
    title: String(row[types[type].title] || row.id || ""),
    ...out,
    _id: undefined,
    ...(plan?.host ? { host: plan.host } : {}),
    links: links(req, row),
    relatedTypes,
    nextAction,
    ...(/^[a-zA-Z0-9._:-]{1,100}$/.test(requestId) ? { requestId } : {}),
    ...(error || lastError || message ? { lastError: clean(error || lastError || message) } : {}),
    timeline: Array.isArray(events)
      ? events.slice(-50).map(event => ({
          at: event.at || event.time || null,
          stage: clean(event.stage || event.type || ""),
          message: clean(event.message || "")
        }))
      : []
  };
}
async function detail(req, type, id) {
  const def = authorize(req, type);
  if (type === "backup") {
    if (!require("./backupFormat").safeBackupId(id)) throw new AppError(400, "errors.validation");
    const row = await require("./backup").inspect(id);
    if (!row.exists) throw new AppError(404, "errors.not_found");
    return {
      type,
      id,
      title: id,
      status: row.restorable ? "requires_verification" : "invalid",
      createdAt: row.createdAt,
      links: [],
      relatedTypes: allowed(req, "task") ? ["task"] : [],
      nextAction: "review_result"
    };
  }
  if (!mongoose.isObjectIdOrHexString(id)) throw new AppError(400, "errors.invalid_id");
  const row = await Model(type).findById(id).select(def.fields).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return safe(req, type, row);
}
async function related(req, type, id, query = {}) {
  const root = await detail(req, type, id),
    target = query.type || (type === "incident" ? "attempt" : "task");
  authorize(req, target);
  if (!["attempt", "task", "repair", "audit"].includes(target)) throw new AppError(400, "errors.validation");
  const where =
    target === "audit" && root.requestId
      ? { requestId: root.requestId }
      : target === "attempt" && type === "incident"
        ? { incident: id }
        : target === "repair" && type === "task"
          ? { taskId: id }
          : target === "task" && ["incident", "repair", "job", "backup"].includes(type)
            ? {
                ["metadata." + { incident: "incidentId", repair: "runId", job: "jobId", backup: "backupId" }[type]]: id
              }
            : null;
  const tablePresentation = require("./tablePresentation");
  const { limit } = require("./apiPagination").parse(query, { defaultLimit: 10 });
  const start = tablePresentation.offset(query, limit);
  const match = tablePresentation.pattern(query.q);
  if (!where) return { root, items: [], ...(start === null ? { nextCursor: null } : { total: 0 }) };
  if (match) {
    const fields = target === "audit" ? ["action"] : [types[target].title, "status"];
    where.$or = fields.map(field => ({ [field]: match }));
  }
  if (query.cursor) {
    if (!mongoose.isObjectIdOrHexString(query.cursor)) throw new AppError(400, "errors.validation");
    where._id = { $lt: query.cursor };
  }
  return tablePresentation.mongoPage(Model(target), where, query, {
    limit,
    select: types[target].fields,
    serialize: row => safe(req, target, row),
    maxTimeMS: 5000
  });
}
async function search(req, query = {}) {
  const q = String(query.q || "").trim();
  if (q.length < 2 || q.length > 80) throw new AppError(400, "errors.validation");
  const candidates = query.type
    ? [query.type]
    : ["incident", "task", "job", "repair", "user", "backup", "audit"].filter(type => allowed(req, type));
  if (!candidates.length) throw new AppError(403, "errors.forbidden");
  const groups = [];
  for (const type of candidates) {
    const def = authorize(req, type);
    if (type === "backup") {
      const page = await require("./backup").search({ q, cursor: query.cursor || null });
      groups.push({
        type,
        items: page.items
          .filter(x => x.id.includes(q))
          .map(x => ({ type, id: x.id, title: x.id, createdAt: x.createdAt })),
        nextCursor: page.nextCursor
      });
      continue;
    }
    const expression = new RegExp("^" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const where = mongoose.isObjectIdOrHexString(q)
      ? { _id: q }
      : {
          $or: [
            { [def.title]: expression },
            ...(type === "user" ? [{ email: expression }] : type === "audit" ? [{ requestId: expression }] : [])
          ]
        };
    if (query.cursor) {
      if (!mongoose.isObjectIdOrHexString(query.cursor)) throw new AppError(400, "errors.validation");
      where._id = { $lt: query.cursor };
    }
    const limit = query.type ? 10 : 5;
    const rows = await Model(type)
      .find(where)
      .select(def.fields)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .maxTimeMS(3000)
      .lean();
    groups.push({
      type,
      items: rows.slice(0, limit).map(row => safe(req, type, row)),
      nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null
    });
  }
  return { groups };
}
module.exports = { detail, related, search, allowed };
