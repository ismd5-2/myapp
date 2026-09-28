/**
 * Mã hoá/giải mã bí mật lưu trong DB bằng AES-256-GCM với khoá TOTP_ENCRYPTION_KEY.
 */
const crypto = require("crypto");

function key() {
  const raw = String(process.env.TOTP_ENCRYPTION_KEY || "").trim();
  if (!/^[a-f0-9]{64}$/i.test(raw)) {
    throw new Error("TOTP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters");
  }
  return Buffer.from(raw, "hex");
}

function encrypt(value) {
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

function decrypt(payload) {
  if (!payload) return "";
  const parts = String(payload).split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw new Error("Invalid encrypted secret");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(parts[1], "base64url"));
  decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[3], "base64url")),
    decipher.final()
  ]).toString("utf8");
}

module.exports = { encrypt, decrypt };
