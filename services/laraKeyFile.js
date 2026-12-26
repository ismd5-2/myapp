"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const AppError = require("./appError");
const derive = promisify(crypto.pbkdf2);
const format = "lara-keys-v1";
const invalid = () => new AppError(400, "language_catalog.invalidBackup");

// Portable across installations. Only ciphertext leaves the export endpoint.
// Version 1 fixes all KDF parameters, never accepting a cost supplied by the file.
async function fileKey(password, salt) {
  if (typeof password !== "string" || password.trim().length < 12 || password.length > 128)
    throw new AppError(400, "language_catalog.passwordLength");
  return derive(password, salt, 600000, 32, "sha256");
}

async function seal(pairs, password) {
  if (!pairs.length) throw new AppError(400, "language_catalog.noKeys");
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", await fileKey(password, salt), iv);
  cipher.setAAD(Buffer.from(format));
  const content = Buffer.concat([cipher.update(JSON.stringify(pairs), "utf8"), cipher.final()]);
  return {
    format,
    salt: salt.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    content: content.toString("base64url")
  };
}

function decode(value, size) {
  if (typeof value !== "string" || !value) throw invalid();
  const bytes = Buffer.from(value, "base64url");
  if ((size && bytes.length !== size) || bytes.toString("base64url") !== value) throw invalid();
  return bytes;
}

async function open(backup) {
  const file = backup?.file;
  if (file?.format !== format) throw invalid();
  const salt = decode(file.salt, 16);
  const iv = decode(file.iv, 12);
  const tag = decode(file.tag, 16);
  const content = decode(file.content);
  const key = await fileKey(backup.password, salt);
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(format));
    decipher.setAuthTag(tag);
    const rows = JSON.parse(Buffer.concat([decipher.update(content), decipher.final()]).toString("utf8"));
    if (!Array.isArray(rows) || !rows.length) throw invalid();
    return rows;
  } catch {
    throw invalid();
  }
}

module.exports = { seal, open };
