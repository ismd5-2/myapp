/**
 * Ghi nhật ký kiểm toán cho hành động quản trị.
 */
const AuditLog = require("../models/AuditLog");
const logger = require("./logger");
const mongoose = require("mongoose");
const AppError = require("./appError");
const { sanitize, sanitizeEntry, changes, normalizeIp, REDACTED } = require("./auditSanitizer");

function context(req) {
  return {
    actor: req?.user?._id || req?.user?.id || null,
    actorSnapshot: req?.user
      ? sanitize({
          id: String(req.user._id || req.user.id || ""),
          name: req.user.name,
          email: req.user.email,
          username: req.user.username
        })
      : null,
    requestId: String(req?.id || req?.requestId || "").slice(0, 160),
    ip: normalizeIp(req?.ip || req?.socket?.remoteAddress),
    deviceHints: req?.deviceHints,
    userAgent: String(req?.get?.("user-agent") || "").slice(0, 500)
  };
}

function values(req, { action, resource, target = "", metadata = null, before, after }) {
  return {
    ...context(req),
    action,
    resource,
    target: String(target || "").slice(0, 240),
    metadata: sanitize(metadata),
    before: sanitize(before),
    after: sanitize(after),
    changes: before !== undefined || after !== undefined ? changes(before, after) : []
  };
}
function changed(entry) {
  try {
    require("./realtime").emitLocalAdmins("admin:audit", { id: String(entry._id) });
  } catch {
    /* Persisted audit does not depend on socket delivery. */
  }
  require("./journalAlerts").afterAudit(entry);
  const incidents = require("./defenseIncidents");
  const signal = incidents.auditSignal(entry);
  if (signal) void incidents.signal(...signal, entry);
}
async function record(req, details, { session = null, strict = false } = {}) {
  try {
    const entry = session
      ? (await AuditLog.create([values(req, details)], { session }))[0]
      : await AuditLog.create(values(req, details));
    require("./journalHealth").observe("audit", true);
    if (!session) changed(entry);
    return entry;
  } catch (error) {
    require("./journalHealth").observe("audit", false);
    logger.warn("audit.write_failed", {
      requestId: req?.id || req?.requestId,
      action: details.action,
      resource: details.resource,
      error: error?.message
    });
    if (strict) throw new AppError(503, "errors.audit_unavailable");
    return null;
  }
}

// Database mutations and their audit entry commit together. Side effects run only
// after commit, never inside a retried MongoDB transaction callback.
async function transaction(req, details, work) {
  const session = await mongoose.startSession();
  let result,
    entry,
    after = [];
  try {
    await session.withTransaction(async () => {
      after = [];
      result = await work({ session, afterCommit: callback => after.push(callback) });
      entry = await record(req, typeof details === "function" ? details(result) : details, { session, strict: true });
    });
  } finally {
    await session.endSession();
  }
  changed(entry);
  for (const callback of after) {
    try {
      await callback();
    } catch (error) {
      logger.error("audit.post_commit_refresh_failed", { auditId: String(entry._id), error });
    }
  }
  return result;
}

// External effects (migrations, host work) need durable admission before work.
// A failure to save the completion must never replay an already completed effect.
async function operation(req, details, work) {
  const admission = await record(
    req,
    { ...details, metadata: { ...details.metadata, outcome: "admitted" } },
    { strict: true }
  );
  try {
    const result = await work();
    await record(req, {
      ...details,
      action: details.action + ".result",
      metadata: { admissionId: String(admission._id), outcome: "succeeded" }
    });
    return result;
  } catch (error) {
    await record(req, {
      ...details,
      action: details.action + ".result",
      metadata: { admissionId: String(admission._id), outcome: "failed_or_unknown" }
    });
    throw error;
  }
}
module.exports = { record, transaction, operation, sanitize, sanitizeEntry, normalizeIp, REDACTED };
