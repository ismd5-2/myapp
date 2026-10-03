/**
 * Ghi nhật ký kiểm toán cho hành động quản trị.
 */
const AuditLog = require("../models/AuditLog");
const logger = require("./logger");
const { sanitize, changes, normalizeIp, REDACTED } = require("./auditSanitizer");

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
    userAgent: String(req?.get?.("user-agent") || "").slice(0, 500)
  };
}

async function record(req, { action, resource, target = "", metadata = null, before, after }) {
  try {
    const entry = await AuditLog.create({
      ...context(req),
      action,
      resource,
      target: String(target || "").slice(0, 240),
      metadata: sanitize(metadata),
      before: sanitize(before),
      after: sanitize(after),
      changes: before !== undefined || after !== undefined ? changes(before, after) : []
    });
    // Admin-only invalidation; clients fetch sanitized data through authenticated HTTP.
    try {
      require("./realtime").emitLocalAdmins("admin:audit", { id: String(entry._id) });
    } catch {
      /* Socket failure does not invalidate a persisted audit entry. */
    }
    return entry;
  } catch (error) {
    logger.warn("audit.write_failed", {
      requestId: req?.id || req?.requestId,
      action,
      resource,
      error: error?.message
    });
    return null;
  }
}

module.exports = { record, sanitize, normalizeIp, REDACTED };
