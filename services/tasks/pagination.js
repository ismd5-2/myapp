"use strict";
const crypto = require("node:crypto");
function secret() {
  const configured = String(process.env.TASK_CURSOR_SECRET || process.env.JWT_SECRET || "");
  if (Buffer.byteLength(configured) >= 32) return configured;
  if (["test", "development"].includes(String(process.env.NODE_ENV || "").toLowerCase())) return "task-cursor-local-v1";
  throw Object.assign(new Error("task_cursor_secret_unavailable"), {
    code: "task_cursor_secret_unavailable",
    status: 503
  });
}
const MAX_CURSOR = 2048;
function encodeCursor(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return body + "." + mac;
}
function decodeCursor(value, { filterHash = "", maxAgeMs = 7 * 86400000 } = {}) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > MAX_CURSOR || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value))
    throw Object.assign(new Error("task_cursor_invalid"), { status: 400, code: "task_cursor_invalid" });
  const [body, mac] = value.split(".");
  const bodyBytes = Buffer.from(body, "base64url");
  const expected = crypto.createHmac("sha256", secret()).update(body).digest();
  let received;
  try {
    received = Buffer.from(mac, "base64url");
  } catch {
    received = Buffer.alloc(0);
  }
  if (
    bodyBytes.toString("base64url") !== body ||
    received.toString("base64url") !== mac ||
    received.length !== expected.length ||
    !crypto.timingSafeEqual(received, expected)
  )
    throw Object.assign(new Error("task_cursor_invalid"), { status: 400, code: "task_cursor_invalid" });
  let payload;
  try {
    payload = JSON.parse(bodyBytes.toString("utf8"));
  } catch {
    throw Object.assign(new Error("task_cursor_invalid"), { status: 400, code: "task_cursor_invalid" });
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !Number.isSafeInteger(payload.t) ||
    payload.t > Date.now() + 60000 ||
    Date.now() - payload.t > maxAgeMs ||
    payload.f !== filterHash ||
    typeof payload.id !== "string" ||
    !Number.isSafeInteger(payload.v) ||
    Math.abs(payload.v) > 8.64e15
  )
    throw Object.assign(new Error("task_cursor_invalid"), { status: 400, code: "task_cursor_invalid" });
  return payload;
}
function canonical(value) {
  if (value instanceof RegExp) return { $regex: value.source, $options: value.flags };
  if (value instanceof Date) return { $date: Number.isFinite(value.getTime()) ? value.toISOString() : null };
  if (value && typeof value.toHexString === "function") return { $oid: value.toHexString() };
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const output = {};
    for (const key of Object.keys(value).sort()) if (value[key] !== undefined) output[key] = canonical(value[key]);
    return output;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  return value;
}
function filterFingerprint(filters) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical(filters || {})))
    .digest("hex")
    .slice(0, 24);
}
function makeCursor(doc, filterHash, field = "createdAt") {
  return encodeCursor({
    t: Date.now(),
    f: filterHash,
    id: String(doc._id),
    v: new Date(doc[field] || doc.createdAt || 0).getTime()
  });
}
function cursorQuery(cursor, field = "createdAt") {
  if (!cursor) return {};
  const date = new Date(cursor.v);
  const id = cursor.id;
  const mongoose = require("mongoose");
  if (!mongoose.Types.ObjectId.isValid(id))
    throw Object.assign(new Error("task_cursor_invalid"), { status: 400, code: "task_cursor_invalid" });
  return { $or: [{ [field]: { $lt: date } }, { [field]: date, _id: { $lt: new mongoose.Types.ObjectId(id) } }] };
}
function pageLimit(value, fallback = 50, maximum = 100) {
  if (value == null || value === "") return fallback;
  if (typeof value !== "string" && typeof value !== "number")
    throw Object.assign(new Error("task_limit_invalid"), { status: 400, code: "task_limit_invalid" });
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > maximum)
    throw Object.assign(new Error("task_limit_invalid"), { status: 400, code: "task_limit_invalid" });
  return n;
}
module.exports = { encodeCursor, decodeCursor, filterFingerprint, makeCursor, cursorQuery, pageLimit };
