/**
 * Kiểm tra biến môi trường bắt buộc NGAY khi khởi động (fail-fast).
 *
 * Mục tiêu: thà không boot còn hơn boot thành công rồi sập giữa chừng vì thiếu cấu hình
 * (ví dụ thiếu TOTP_ENCRYPTION_KEY thì mọi thao tác 2FA sẽ 500 tại runtime).
 */
const crypto = require("crypto");

/** Secret bị coi là yếu nếu quá ngắn hoặc còn dùng giá trị mẫu trong .env.example. */
function isWeakSecret(value) {
  if (!value || value.length < 32) return true;
  return /replace|change|secret|password/i.test(value);
}

/** Khoá mã hoá TOTP phải là đúng 32 byte dạng hex (yêu cầu của AES-256-GCM). */
function isValidTotpKey(value) {
  return /^[a-f0-9]{64}$/i.test(String(value || "").trim());
}

function validate() {
  const errors = [];
  if (!process.env.MONGO_URI) errors.push("MONGO_URI is required");
  if (process.env.APP_NAME !== undefined && !process.env.APP_NAME.trim()) errors.push("APP_NAME cannot be blank");
  if (!String(process.env.APP_URL || "").trim()) errors.push("APP_URL is required");
  const cacheDriver = String(process.env.CACHE_DRIVER || "memory")
    .trim()
    .toLowerCase();
  const realtimeDriver = String(process.env.REALTIME_DRIVER || cacheDriver)
    .trim()
    .toLowerCase();
  const rateLimitStore = String(process.env.RATE_LIMIT_STORE || "memory")
    .trim()
    .toLowerCase();
  if (!["memory", "redis"].includes(cacheDriver)) errors.push("CACHE_DRIVER must be memory or redis");
  if (!["memory", "redis"].includes(realtimeDriver)) errors.push("REALTIME_DRIVER must be memory or redis");
  if (!["memory", "redis", "mongo"].includes(rateLimitStore))
    errors.push("RATE_LIMIT_STORE must be memory, redis or mongo");
  if ([cacheDriver, realtimeDriver, rateLimitStore].includes("redis") && !String(process.env.REDIS_URL || "").trim())
    errors.push("REDIS_URL is required when Redis-backed cache/realtime/rate-limit is enabled");
  if (isWeakSecret(process.env.JWT_SECRET))
    errors.push("JWT_SECRET must be at least 32 characters and must not use a placeholder value");
  // services/secretCrypto.js ném lỗi khi khoá sai định dạng; bắt sớm tại đây để
  // lỗi cấu hình không biến thành lỗi 500 lúc người dùng bật 2FA.
  if (!process.env.SECRET_KEYRING_FILE && !isValidTotpKey(process.env.TOTP_ENCRYPTION_KEY)) {
    errors.push("TOTP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)");
  }
  for (const [variable, purpose] of [
    ["SECRET_KEYRING_FILE", "secrets"],
    ["BACKUP_KEYRING_FILE", "backup"]
  ]) {
    if (process.env[variable]) {
      try {
        require("./secretKeyring").active(purpose);
      } catch {
        errors.push(variable + " must reference a readable private keyring for " + purpose);
      }
    }
  }
  if (errors.length) {
    const error = new Error(`Invalid environment configuration: ${errors.join("; ")}`);
    error.code = "ENV_INVALID";
    throw error;
  }
}

/** Tiện ích sinh secret ngẫu nhiên đủ mạnh (dùng cho tài liệu/hướng dẫn cài đặt). */
function generateSecret(bytes = 48) {
  return crypto.randomBytes(bytes).toString("base64url");
}

module.exports = { validate, generateSecret, isWeakSecret, isValidTotpKey };
