"use strict";

const crypto = require("node:crypto");
const { serialize, deserialize } = require("bson");
const AppError = require("./appError");

const PREFIX = "dbq1.";
const TTL_MS = 15 * 60 * 1000;
const MAX_BYTES = 1024;

function cursorKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) return null;
  return crypto.createHmac("sha256", secret).update("database-query-cursor-v1").digest();
}

function scope(database, collection, match, options, actor, limit) {
  return serialize({
    environment: process.env.APP_URL || "",
    database,
    collection,
    actor: String(actor),
    limit,
    match,
    ...options
  });
}

function issue(anchor, offset, context, key) {
  const payload = serialize({ anchor, offset, until: Date.now() + TTL_MS });
  if (payload.length > MAX_BYTES) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function parse(cursor, context, key) {
  try {
    const token = cursor.slice(PREFIX.length);
    if (!key || !/^[A-Za-z0-9_-]+$/.test(token) || token.length > Math.ceil(((MAX_BYTES + 28) * 4) / 3)) {
      throw new Error("Invalid cursor encoding");
    }
    const buffer = Buffer.from(token, "base64url");
    if (buffer.length <= 28 || buffer.toString("base64url") !== token) throw new Error("Invalid cursor encoding");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, buffer.subarray(0, 12));
    decipher.setAAD(context);
    decipher.setAuthTag(buffer.subarray(12, 28));
    const bytes = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
    const payload = deserialize(bytes, { promoteLongs: false, bsonRegExp: true });
    if (
      !Object.hasOwn(payload, "anchor") ||
      !Number.isSafeInteger(payload.offset) ||
      payload.offset < 1 ||
      !Number.isSafeInteger(payload.until) ||
      payload.until < Date.now()
    ) {
      throw new Error("Cursor expired or incomplete");
    }
    return payload;
  } catch {
    throw new AppError(400, "errors.validation");
  }
}

module.exports = { PREFIX, cursorKey, scope, issue, parse };
