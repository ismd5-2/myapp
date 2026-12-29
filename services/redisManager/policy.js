"use strict";
const crypto = require("node:crypto");
const AppError = require("../appError");
const permission = require("../adminPermissions");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const prefix = () =>
  String(process.env.REDIS_PREFIX || "app")
    .trim()
    .replace(/[^a-z0-9_.-]/gi, "_")
    .slice(0, 80) || "app";
const invalid = (key = "errors.validation", status = 400) => {
  throw new AppError(status, key);
};
const can = (req, grant) => permission.can(req.user, grant);
function need(req, ...grants) {
  if (!grants.every(grant => can(req, grant))) invalid("errors.forbidden", 403);
}
function name(key) {
  if (
    typeof key !== "string" ||
    !key.trim() ||
    /[\x00-\x1f\x7f\ufffd]/u.test(key) ||
    Buffer.byteLength(key) > 512 ||
    Buffer.from(key).toString() !== key
  )
    invalid();
  return key;
}
const grants = {
  users: "users.read",
  config: "settings.read",
  features: "features.read",
  "permissions.roles": "permissions.read"
};
const sensitive =
  /(?:^|[:._{}-])(sessions?|(?:access|refresh|bot)?tokens?|(?:client)?secrets?|passwords?|passphrase|jwt|auth|otp|private|credentials?|refresh|api.?key|locks?|lease|rate.?limit|cache-lock|cache-revision|shared|realtime|oauth|csrf|security|queue|jobs?)(?:[:._{}-]|$)/i;
function classify(key) {
  const base = prefix() + ":";
  if (key.startsWith(base + "ratelimit:") && /^[\w-]+:\d+$/.test(key.slice(base.length + 10))) return { kind: "limit" };
  if (key.startsWith(base + "cache:")) {
    const [namespace, encoded, ...rest] = key.slice(base.length + 6).split(":");
    if (Object.hasOwn(grants, namespace) && encoded && !rest.length && /^[\w-]+$/.test(encoded)) {
      const id = Buffer.from(encoded, "base64url").toString();
      if (Buffer.from(id).toString("base64url") === encoded && /^[\w.-]{1,128}$/.test(id))
        return { kind: "cache", namespace, id, grant: grants[namespace] };
    }
    return { kind: "protected" };
  }
  if (
    sensitive.test(key) ||
    /(?:^|:)cache(?:[-:]|$)/i.test(key) ||
    (key.startsWith(base) && !key.startsWith(base + "data:"))
  )
    return { kind: "protected" };
  return { kind: "data" };
}
function ordinary(key) {
  if (classify(name(key)).kind !== "data") invalid("errors.forbidden", 403);
  return key;
}
function connectionIds() {
  const ids = {};
  // Only server-provisioned endpoints. Never accept credentials or URLs in a request.
  if (process.env.REDIS_URL) ids.main = process.env.REDIS_URL;
  let configured;
  try {
    configured = JSON.parse(process.env.REDIS_MANAGER_CONNECTIONS || "{}");
  } catch {
    invalid("redis_manager.connections_error", 503);
  }
  if (!configured || typeof configured !== "object" || Array.isArray(configured) || Object.keys(configured).length > 5)
    invalid("redis_manager.connections_error", 503);
  for (const [id, url] of Object.entries(configured)) {
    if (!/^[A-Za-z][\w-]{0,30}$/.test(id) || id === "main" || typeof url !== "string" || !/^rediss?:\/\/[^/]/.test(url))
      invalid("redis_manager.connections_error", 503);
    ids[id] = url;
  }
  return ids;
}
function connection(req, id = "main") {
  need(req, "redis.read");
  const ids = connectionIds();
  if (typeof id !== "string" || !Object.hasOwn(ids, id)) invalid("redis_manager.connections_error", 503);
  if (id !== "main" && req.user.role !== "admin") invalid("errors.forbidden", 403);
  return { id, url: ids[id], fingerprint: hash(JSON.stringify([id, ids[id], prefix()])) };
}
function ttl(input, now = Date.now()) {
  if (input === undefined || input === "keep" || input === "persist") return input ?? "keep";
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid();
  const absolute = Object.hasOwn(input, "at");
  const value = absolute ? input.at : input.ms;
  const duration = absolute ? value - now : value;
  if (!Number.isSafeInteger(value) || duration < 1 || duration > 315360000000) invalid("redis_manager.invalid_ttl");
  return absolute ? { at: value } : { ms: value };
}
const types = ["string", "hash", "list", "set", "zset"];
function validateValue(type, value) {
  const valid = s => typeof s === "string" && !s.includes("\ufffd") && Buffer.from(s).toString() === s;
  const pair = ["hash", "zset"].includes(type);
  if (!types.includes(type)) invalid();
  if (type === "string") {
    if (!valid(value)) invalid();
  } else {
    if (!Array.isArray(value) || value.length < 1 || value.length > 200) invalid();
    for (const v of value) {
      if (pair) {
        if (!Array.isArray(v) || v.length !== 2 || !valid(v[0])) invalid();
        if (type === "hash" ? !valid(v[1]) : !Number.isFinite(v[1])) invalid();
      } else if (!valid(v)) invalid();
    }
    if (type !== "list" && new Set(value.map(v => (pair ? v[0] : v))).size !== value.length)
      invalid("redis_manager.duplicate");
  }
  if (Buffer.byteLength(JSON.stringify(value)) > 65536) invalid("redis_manager.too_large", 413);
  return value;
}
module.exports = {
  hash,
  prefix,
  invalid,
  can,
  need,
  name,
  connectionIds,
  connection,
  classify,
  ordinary,
  ttl,
  types,
  validateValue
};
