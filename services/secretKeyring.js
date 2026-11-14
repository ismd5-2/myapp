"use strict";
const fs = require("node:fs");
const crypto = require("node:crypto");
const ID = /^[A-Za-z0-9_-]{1,40}$/;
function ring(purpose = "secrets", file) {
  if (!["secrets", "backup"].includes(purpose)) throw new Error("keyring_purpose_invalid");
  file ??= process.env[purpose === "backup" ? "BACKUP_KEYRING_FILE" : "SECRET_KEYRING_FILE"];
  if (!file) return { active: "legacy", keys: {}, legacyKeyId: null };
  let descriptor;
  try {
    descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(descriptor);
    if (
      !stat.isFile() ||
      stat.size > 32768 ||
      stat.mode & 0o077 ||
      (process.getuid && ![0, process.getuid()].includes(stat.uid))
    )
      throw new Error("keyring_permissions_invalid");
    const data = JSON.parse(fs.readFileSync(descriptor, "utf8"));
    if (
      !data ||
      data.purpose !== purpose ||
      !ID.test(data.active || "") ||
      !data.keys ||
      typeof data.keys !== "object" ||
      Array.isArray(data.keys) ||
      Object.keys(data.keys).length > 32 ||
      Object.entries(data.keys).some(([id, key]) => !ID.test(id) || !/^[a-f0-9]{64}$/i.test(key)) ||
      (data.active !== "legacy" && !Object.hasOwn(data.keys, data.active)) ||
      (data.legacyKeyId && !Object.hasOwn(data.keys, data.legacyKeyId))
    )
      throw new Error("keyring_format_invalid");
    return data;
  } catch (error) {
    if (/^keyring_/.test(error.message)) throw error;
    throw new Error("keyring_unavailable");
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}
function legacy(purpose = "secrets", data = ring(purpose)) {
  const raw = data.legacyKeyId
    ? data.keys[data.legacyKeyId]
    : purpose === "backup"
      ? process.env.BACKUP_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY
      : process.env.TOTP_ENCRYPTION_KEY;
  if (!raw && purpose === "backup") return legacy("secrets");
  if (!/^[a-f0-9]{64}$/i.test(raw || "")) throw new Error("keyring_legacy_key_unavailable");
  return Buffer.from(raw, "hex");
}
function key(id, purpose = "secrets") {
  const data = ring(purpose);
  if (id === "legacy") return legacy(purpose, data);
  if (!ID.test(id || "") || !Object.hasOwn(data.keys, id)) throw new Error("keyring_key_unavailable");
  return Buffer.from(data.keys[id], "hex");
}
function active(purpose = "secrets") {
  const data = ring(purpose);
  return {
    id: data.active,
    key: data.active === "legacy" ? legacy(purpose, data) : Buffer.from(data.keys[data.active], "hex")
  };
}
function status(purpose = "secrets") {
  const data = ring(purpose),
    current = active(purpose);
  const ids = [...new Set(["legacy", ...Object.keys(data.keys)])].sort();
  return {
    purpose,
    activeId: current.id,
    versioned: current.id !== "legacy",
    keys: ids.map(id => ({ id, mode: id === current.id ? "active" : "decrypt-only" })),
    fingerprint: crypto
      .createHash("sha256")
      .update(purpose)
      .update(data.active)
      .update(JSON.stringify(ids.map(id => [id, key(id, purpose).toString("hex")])))
      .digest("hex")
  };
}
module.exports = { ring, legacy, key, active, status, validId: value => ID.test(value || "") };
