"use strict";

const SENSITIVE =
  /(pass(word)?|token|secret|(?:api|access)[ _-]?key|authorization|cookie|session|otp|credential|private[ _-]?key|signed.?url)/i;
const REDACTED = "[REDACTED]";
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const MAX_DEPTH = 5;
const MAX_KEYS = 50;
const MAX_ARRAY = 50;
const MAX_STRING = 1200;
const ALLOWED_TOP_LEVEL = new Set([
  "id",
  "kind",
  "category",
  "title",
  "titleKey",
  "titleParams",
  "status",
  "nativeStatus",
  "outcome",
  "source",
  "sourceNamespace",
  "sourceId",
  "sourceVersion",
  "resourceType",
  "resourceId",
  "resourceScope",
  "parentTaskId",
  "correlationId",
  "nodeId",
  "engine",
  "riskLevel",
  "priority",
  "progress",
  "progressMode",
  "progressCompleted",
  "progressTotal",
  "progressUnit",
  "stage",
  "message",
  "messageKey",
  "errorCode",
  "errorMessage",
  "blockedReason",
  "retryable",
  "attempt",
  "maxAttempts",
  "nextRetryAt",
  "queuedAt",
  "scheduledAt",
  "startedAt",
  "finishedAt",
  "heartbeatAt",
  "version",
  "lastSourceSeq",
  "lastReconciledAt",
  "lastSeenAt",
  "stale",
  "result",
  "metadata",
  "archivedAt",
  "retentionClass",
  "protectedUntil",
  "createdAt",
  "updatedAt",
  "actor",
  "initiatorType",
  "isTerminal",
  "capabilities",
  "dependencyIds"
]);
function safeText(value, max = MAX_STRING) {
  if (value == null) return "";
  let text = String(value).replace(ANSI, "").replace(CONTROL, "");
  text = text
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi, REDACTED)
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, REDACTED)
    .replace(/(Bearer\s+)\S+/gi, "$1" + REDACTED)
    .replace(/(\bauthorization\s*[:=]\s*Basic\s+)\S+/gi, "$1" + REDACTED)
    .replace(/(\bauthorization\s*[:=]\s*)(?!Bearer\b|Basic\b)[^\s,}]+/gi, "$1" + REDACTED)
    .replace(/(\b(?:mongodb(?:\+srv)?|https?):\/\/)[^/@\s]+@/gi, "$1" + REDACTED + "@")
    .replace(
      /\b(password|secret|token|(?:api|access)[ _-]?key|private[ _-]?key)\s*[:=]\s*[^\s,}]+/gi,
      "$1=" + REDACTED
    );
  if (text.length > max) {
    const marker = "…[TRUNCATED]";
    text = max <= marker.length ? marker.slice(0, Math.max(0, max)) : text.slice(0, max - marker.length) + marker;
  }
  return text;
}
function sanitizeValue(value, depth = 0, key = "") {
  if (SENSITIVE.test(key)) return REDACTED;
  if (depth > MAX_DEPTH) return "[TRUNCATED]";
  if (value == null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return safeText(value);
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (typeof value?.toHexString === "function") return value.toHexString();
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map(item => sanitizeValue(item, depth + 1));
  if (typeof value === "object") {
    const out = Object.create(null);
    for (const [childKey, child] of Object.entries(value).slice(0, MAX_KEYS))
      out[safeText(childKey, 80)] = sanitizeValue(child, depth + 1, childKey);
    return out;
  }
  return null;
}
function sanitizeMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [key, child] of Object.entries(value).slice(0, MAX_KEYS)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,59}$/.test(key) || DANGEROUS_KEYS.has(key) || SENSITIVE.test(key)) continue;
    if (child == null || typeof child === "boolean" || (typeof child === "number" && Number.isFinite(child)))
      out[key] = child;
    else if (typeof child === "string") out[key] = safeText(child, 240);
  }
  return out;
}
function serializeTask(doc, { includeActor = true } = {}) {
  const v = doc?.toObject ? doc.toObject() : doc;
  if (!v) return null;
  const result = {};
  for (const key of ALLOWED_TOP_LEVEL) {
    if (["actor", "metadata", "result", "titleParams", "capabilities", "dependencyIds"].includes(key)) continue;
    if (v[key] !== undefined) result[key] = sanitizeValue(v[key], 0, key);
  }
  result.id = String(v._id || v.id || "");
  result.kind = safeText(v.kind, 80);
  result.title = safeText(v.title, 180);
  result.status = safeText(v.status, 40);
  const hasProgress = v.progress !== null && v.progress !== undefined && Number.isFinite(Number(v.progress));
  const rejectedRestore = v.sourceNamespace === "backup-host" && v.nativeStatus === "rejected";
  result.progress = rejectedRestore || v.progressMode === "indeterminate" || !hasProgress ? null : Number(v.progress);
  result.progressMode = result.progress === null ? "indeterminate" : "determinate";
  if (rejectedRestore) {
    result.progressCompleted = null;
    result.progressTotal = null;
  }
  result.metadata = sanitizeMetadata(v.metadata);
  result.titleParams = sanitizeMetadata(v.titleParams);
  result.capabilities = sanitizeMetadata(v.capabilities);
  result.dependencyIds = Array.isArray(v.dependencyIds) ? v.dependencyIds.slice(0, 100).map(String) : [];
  result.result = sanitizeMetadata(v.result);
  if (includeActor && v.actor)
    result.actor = {
      id: String(v.actor._id || v.actor),
      name: safeText(v.actor.name || "", 120),
      email: safeText(v.actor.email || "", 254)
    };
  return result;
}
module.exports = { SENSITIVE, REDACTED, safeText, sanitizeValue, sanitizeMetadata, serializeTask };
