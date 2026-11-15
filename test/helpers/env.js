/**
 * Biến môi trường mặc định cho unit test.
 *
 * Một số service mã hoá secret (TOTP, SMTP, OAuth client secret) bằng
 * TOTP_ENCRYPTION_KEY và ném `keyring_legacy_key_unavailable` khi thiếu key.
 * Trước đây test fail trên máy dev không export biến này dù logic hoàn toàn đúng.
 *
 * Giá trị dưới đây CHỈ dùng cho test, không phải secret thật. Nếu môi trường đã
 * đặt sẵn (CI/browser test dùng key riêng) thì giữ nguyên.
 */
process.env.TOTP_ENCRYPTION_KEY =
  process.env.TOTP_ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
process.env.NODE_ENV = process.env.NODE_ENV || "test";

module.exports = {};
