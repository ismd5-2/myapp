/** Personal account-security history. Stores only bounded, non-secret metadata. */
const UserActivity = require("../models/UserActivity");
const logger = require("./logger");
const deviceInfo = require("./deviceInfo");

const ALLOWED_METADATA = new Set([
  "keyId",
  "keyName",
  "revoked",
  "loginAlerts",
  "loginApproval",
  "approvalId",
  "sessionId",
  "targetIp",
  "targetUserAgent",
  "targetDeviceLabel",
  "currentSession"
]);

function safeMetadata(input) {
  const output = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return output;
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_METADATA.has(key)) continue;
    if (typeof value === "boolean") output[key] = value;
    else if (typeof value === "number" && Number.isFinite(value)) output[key] = value;
    else if (typeof value === "string") output[key] = value.slice(0, key === "targetUserAgent" ? 1000 : 200);
  }
  return output;
}

function requestMetadata(req) {
  return {
    ip: String(req?.ip || "").slice(0, 160),
    deviceHints: req?.deviceHints,
    userAgent: String(req?.get?.("user-agent") || "").slice(0, 1000)
  };
}

function serialize(item) {
  const value = item?.toObject ? item.toObject() : item;
  if (!value) return null;
  const metadata = safeMetadata(value.metadata);
  if (metadata.targetUserAgent && !metadata.targetDeviceLabel)
    metadata.targetDeviceLabel = deviceInfo.describe(metadata.targetUserAgent).label;
  return {
    id: String(value._id),
    type: value.type,
    source: value.source || "self",
    ip: value.ip || "",
    userAgent: value.userAgent || "",
    deviceLabel: value.userAgent ? deviceInfo.describe(value.userAgent, value.deviceHints).label : "",
    metadata,
    createdAt: value.createdAt
  };
}

async function record(userId, type, options = {}) {
  try {
    const item = await UserActivity.create({
      user: userId,
      type,
      source: options.source || "self",
      requestId: String(options.requestId || "").slice(0, 100),
      ip: String(options.ip || "").slice(0, 160),
      deviceHints: deviceInfo.hints(options.deviceHints),
      userAgent: String(options.userAgent || "").slice(0, 1000),
      metadata: safeMetadata(options.metadata)
    });
    if (type === "two_factor_disabled" && item.source === "self")
      void require("./defenseIncidents").signal("twofactor.disabled", "user", userId, item);
    const data = serialize(item);
    require("./realtime").emitLocalUser(String(userId), "account:activity", data);
    return data;
  } catch (error) {
    logger.error("user_activity.record_failed", { userId: String(userId || ""), type, error });
    return null;
  }
}

async function recordRequest(userId, type, req, metadata = {}, source = "self") {
  return record(userId, type, { ...requestMetadata(req), requestId: req?.id, metadata, source });
}

async function list(userId, { limit = 25, before = null } = {}) {
  const safeLimit = Math.min(50, Math.max(1, Number(limit) || 25));
  const filter = { user: userId };
  if (before) filter._id = { $lt: before };
  const rows = await UserActivity.find(filter)
    .sort({ _id: -1 })
    .limit(safeLimit + 1)
    .lean();
  const hasMore = rows.length > safeLimit;
  const items = rows.slice(0, safeLimit).map(serialize);
  return {
    items,
    nextCursor: hasMore && items.length ? items.at(-1).id : null,
    retentionDays: require("./retention").days("userActivity")
  };
}

module.exports = { record, recordRequest, list, safeMetadata, requestMetadata, serialize };
