"use strict";

// S5: fail-closed scheduler/webhook policy. Validation only; no device dispatch.
const crypto = require("node:crypto");
const ID = /^[a-z][a-z0-9_-]{2,63}$/;
const MIN_INTERVAL_MS = 60 * 60 * 1000;
const MAX_INTERVAL_MS = 30 * 24 * MIN_INTERVAL_MS;
function reject() {
  const error = new Error("ANDROID_AUTOMATION_S5_INVALID_TRIGGER");
  error.code = "ANDROID_AUTOMATION_S5_INVALID_TRIGGER";
  throw error;
}
function plain(v) {
  return (
    v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
  );
}
function validateTrigger(raw) {
  if (
    !plain(raw) ||
    Object.keys(raw).some(k => !["type", "scriptId", "deviceId", "intervalMs", "enabled"].includes(k)) ||
    !ID.test(raw.scriptId || "") ||
    typeof raw.deviceId !== "string" ||
    !/^[a-f\d]{24}$/i.test(raw.deviceId) ||
    typeof raw.enabled !== "boolean"
  )
    reject();
  if (raw.type === "interval") {
    if (!Number.isSafeInteger(raw.intervalMs) || raw.intervalMs < MIN_INTERVAL_MS || raw.intervalMs > MAX_INTERVAL_MS)
      reject();
  } else if (raw.type === "webhook") {
    if (raw.intervalMs !== undefined) reject();
  } else reject();
  return Object.freeze({
    type: raw.type,
    scriptId: raw.scriptId,
    deviceId: raw.deviceId.toLowerCase(),
    enabled: raw.enabled,
    ...(raw.type === "interval" ? { intervalMs: raw.intervalMs } : {})
  });
}
function verifyWebhook(secret, rawBody, signature) {
  if (
    typeof secret !== "string" ||
    secret.length < 32 ||
    !Buffer.isBuffer(rawBody) ||
    rawBody.length > 65536 ||
    typeof signature !== "string" ||
    !/^sha256=[0-9a-f]{64}$/i.test(signature)
  )
    return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  const actual = Buffer.from(signature.slice(7), "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function nextInterval(now, previous, intervalMs) {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(previous) ||
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < MIN_INTERVAL_MS ||
    intervalMs > MAX_INTERVAL_MS
  )
    reject();
  // Skip missed occurrences rather than replaying a backlog of device actions.
  const next = previous > now ? previous : previous + (Math.floor((now - previous) / intervalMs) + 1) * intervalMs;
  if (!Number.isSafeInteger(next)) reject();
  return next;
}
module.exports = { validateTrigger, verifyWebhook, nextInterval, MIN_INTERVAL_MS };
