/**
 * Loại bỏ dữ liệu nhạy cảm khỏi metadata trước khi ghi vào nhật ký kiểm toán.
 */
const REDACTED = "[REDACTED]";
const SENSITIVE =
  /(pass(word)?|token|secret|(?:api|access)[_-]?key|authorization|cookie|session|otp|credential|private[_-]?key)/i;

function sanitize(value, depth = 0, { unlimited = false } = {}) {
  if (!unlimited && depth > 6) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value.toHexString === "function") return value.toHexString();
  if (Array.isArray(value))
    return value.slice(0, unlimited ? undefined : 100).map(item => sanitize(item, depth + 1, { unlimited }));
  if (typeof value === "object") {
    const output = Object.create(null);
    for (const [key, child] of Object.entries(value).slice(0, unlimited ? undefined : 100))
      output[key] =
        SENSITIVE.test(key) || (key === "value" && SENSITIVE.test(String(value.key || "")))
          ? REDACTED
          : sanitize(child, depth + 1, { unlimited });
    return output;
  }
  if (typeof value === "string") {
    const text = value
      .replace(/(Bearer\s+)\S+/gi, "$1[REDACTED]")
      .replace(/(\b(?:mongodb(?:\+srv)?|https?):\/\/)[^/@\s]+@/gi, "$1[REDACTED]@")
      .replace(/\b(password|secret|token|(?:api|access)[_-]?key)\s*[:=]\s*[^\s,}]+/gi, "$1=[REDACTED]");
    return !unlimited && text.length > 2000 ? text.slice(0, 2000) + "…" : text;
  }
  return value;
}

function sanitizeEntry(entry) {
  const safe = sanitize(entry);
  if (Array.isArray(safe.changes)) {
    const sensitiveValue =
      SENSITIVE.test(String(entry.before?.key ?? "")) || SENSITIVE.test(String(entry.after?.key ?? ""));
    for (const change of safe.changes) {
      if (typeof change?.field !== "string") continue;
      if (SENSITIVE.test(change.field) || (sensitiveValue && change.field === "value")) {
        if (change.before != null) change.before = REDACTED;
        if (change.after != null) change.after = REDACTED;
      }
    }
  }
  return safe;
}

function normalizeIp(value) {
  const ip = String(value || "")
    .split(",")[0]
    .trim();
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

/** Retain evidence that a secret changed, while persisting only sanitized values. */
function changes(before, after) {
  const safeBefore = sanitize(before),
    safeAfter = sanitize(after),
    result = [];
  const plain = value => value && typeof value === "object" && !Array.isArray(value);
  function visit(left, right, safeLeft, safeRight, field = "", depth = 0) {
    if (JSON.stringify(left) === JSON.stringify(right) || result.length >= 100) return;
    if (depth < 5 && plain(left) && plain(right)) {
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
        visit(
          left[key],
          right[key],
          typeof safeLeft === "object" ? safeLeft?.[key] : safeLeft,
          typeof safeRight === "object" ? safeRight?.[key] : safeRight,
          field ? field + "." + key : key,
          depth + 1
        );
    } else result.push({ field: field || "$", before: safeLeft ?? null, after: safeRight ?? null });
  }
  visit(before, after, safeBefore, safeAfter);
  return result;
}
module.exports = { sanitize, sanitizeEntry, changes, normalizeIp, REDACTED };
