/**
 * Mã hoá/giải mã bí mật lưu trong DB bằng AES-256-GCM với khoá TOTP_ENCRYPTION_KEY.
 */
const crypto = require("crypto");
const keyring = require("./secretKeyring");

function key() {
  return keyring.key("legacy");
}

function encrypt(value) {
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const active = keyring.active();
  const cipher = crypto.createCipheriv("aes-256-gcm", active.key, iv);
  if (active.id !== "legacy") cipher.setAAD(Buffer.from("app-secret-v2:" + active.id));
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    ...(active.id === "legacy" ? ["v1"] : ["v2", active.id]),
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url")
  ].join(".");
}

function decrypt(payload) {
  if (!payload) return "";
  const parts = String(payload).split(".");
  const v2 = parts[0] === "v2";
  if (v2 ? parts.length !== 5 || !keyring.validId(parts[1]) : parts.length !== 4 || parts[0] !== "v1")
    throw new Error("Invalid encrypted secret");
  const index = v2 ? 2 : 1;
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    v2 ? keyring.key(parts[1]) : key(),
    Buffer.from(parts[index], "base64url")
  );
  if (v2) decipher.setAAD(Buffer.from("app-secret-v2:" + parts[1]));
  decipher.setAuthTag(Buffer.from(parts[index + 1], "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(parts[index + 2], "base64url")), decipher.final()]).toString(
    "utf8"
  );
}

function isEncrypted(value) {
  return typeof value === "string" && /^v[12]\./.test(value);
}
function inspect(value) {
  if (!isEncrypted(value)) return null;
  const parts = value.split(".");
  return {
    version: parts[0],
    keyId: parts[0] === "v1" ? "legacy" : parts[1],
    needsRotation: (parts[0] === "v1" ? "legacy" : parts[1]) !== keyring.active().id
  };
}
module.exports = { encrypt, decrypt, isEncrypted, inspect };
