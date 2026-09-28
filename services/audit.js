/**
 * Ghi nhật ký kiểm toán cho hành động quản trị.
 */
const AuditLog = require("../models/AuditLog");
const logger = require("./logger");
const { sanitize, normalizeIp, REDACTED } = require("./auditSanitizer");

function context(req) {
  return {
    actor: req?.user?._id || req?.user?.id || null,
    requestId: String(req?.id || req?.requestId || "").slice(0, 160),
    ip: normalizeIp(req?.ip || req?.socket?.remoteAddress),
    userAgent: String(req?.get?.("user-agent") || "").slice(0, 500)
  };
}

async function record(req, { action, resource, target = "", metadata = null }) {
  try {
    return await AuditLog.create({
      ...context(req),
      action,
      resource,
      target: String(target || "").slice(0, 240),
      metadata: sanitize(metadata)
    });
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
