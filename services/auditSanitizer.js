/**
 * Loại bỏ dữ liệu nhạy cảm khỏi metadata trước khi ghi vào nhật ký kiểm toán.
 */
const REDACTED = "[REDACTED]";
const SENSITIVE = /(pass(word)?|token|secret|api[_-]?key|authorization|cookie|session|otp|private[_-]?key)/i;

function sanitize(value, depth = 0) {
  if (depth > 6) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 100).map(item => sanitize(item, depth + 1));
  if (typeof value === "object") {
    const output = {};
    for (const [key, child] of Object.entries(value).slice(0, 100))
      output[key] = SENSITIVE.test(key) ? REDACTED : sanitize(child, depth + 1);
    return output;
  }
  if (typeof value === "string") return value.length > 2000 ? `${value.slice(0, 2000)}…` : value;
  return value;
}

function normalizeIp(value) {
  const ip = String(value || "")
    .split(",")[0]
    .trim();
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

module.exports = { sanitize, normalizeIp, REDACTED };
