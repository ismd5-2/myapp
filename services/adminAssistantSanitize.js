const secretCrypto = require("./secretCrypto");
const AppError = require("./appError");
const profiles = require("./adminAssistantProfiles");
const SENSITIVE = /(pass(word)?|token|secret|key|authorization|cookie|session|credential)/i;

function assertAdmin(req) {
  if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
}
function redact(value) {
  let text = String(value ?? "");
  // Remove configured secrets even when embedded in free-form messages.
  for (const [key, raw] of Object.entries({ ...process.env, ...(globalThis.configs || {}) })) {
    if (!SENSITIVE.test(key) || typeof raw !== "string") continue;
    const secrets = [raw];
    if (secretCrypto.isEncrypted(raw)) {
      try {
        secrets.push(secretCrypto.decrypt(raw));
      } catch {
        /* unreadable secret */
      }
    }
    for (const secret of secrets) if (secret.length >= 6) text = text.split(secret).join("[REDACTED]");
  }
  return profiles
    .mask(text)
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[REDACTED]")
    .replace(/\bsk-[a-zA-Z0-9_-]+/g, "[REDACTED]")
    .replace(/\bBearer\s+[^\s"'<>]+/gi, "Bearer [REDACTED]")
    .replace(
      /(["']?(?:password|passwordHash|secret|token|api[_-]?key|access[_-]?key|authorization|cookie|set-cookie|auth_token|session_id)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      "$1[REDACTED]"
    )
    .replace(/(\b(?:mongodb(?:\+srv)?|https?):\/\/)[^/@\s]+@/gi, "$1[REDACTED]@")
    .replace(/([?&](?:[^=&\s]*(?:token|key|password|secret)[^=&\s]*)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[EMAIL]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP]")
    .slice(0, 24000);
}
function safe(value, depth = 0) {
  if (depth > 7) return "[TRUNCATED]";
  if (value == null) return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 30).map(item => safe(item, depth + 1));
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 60)
        .map(([key, item]) => [key, SENSITIVE.test(key) ? "[REDACTED]" : safe(item, depth + 1)])
    );
  return typeof value === "string" ? redact(value) : value;
}
module.exports = { assertAdmin, redact, safe };
