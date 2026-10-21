"use strict";

// S7 deterministic orchestration plan. This module never dispatches device commands.
const ID = /^[a-z][a-z0-9_-]{2,63}$/;
const DEVICE = /^[a-f0-9]{24}$/i;
function invalid() {
  const error = new Error("ANDROID_ORCHESTRATION_INVALID");
  error.code = "ANDROID_ORCHESTRATION_INVALID";
  throw error;
}
function planBatch(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(key => !["scriptId", "revision", "devices", "maxParallel"].includes(key)) ||
      !ID.test(input.scriptId || "") || !Number.isSafeInteger(input.revision) ||
      input.revision < 1 || !Array.isArray(input.devices) ||
      input.devices.length < 1 || input.devices.length > 20 ||
      !Number.isSafeInteger(input.maxParallel) || input.maxParallel < 1 || input.maxParallel > 3) invalid();
  const devices = input.devices.map(value => {
    if (typeof value !== "string" || !DEVICE.test(value)) invalid();
    return value.toLowerCase();
  });
  if (new Set(devices).size !== devices.length) invalid();
  return Object.freeze({
    scriptId: input.scriptId,
    revision: input.revision,
    maxParallel: Math.min(input.maxParallel, devices.length),
    // Preserve explicit operator order; do not silently retry offline devices.
    devices: Object.freeze(devices)
  });
}
function classifyDevice(status) {
  if (!status || typeof status !== "object" || Array.isArray(status) ||
      Object.keys(status).some(key => !["online", "authorized", "leaseAvailable"].includes(key)) ||
      ["online", "authorized", "leaseAvailable"].some(key => typeof status[key] !== "boolean")) invalid();
  if (!status.authorized) return "denied";
  if (!status.online) return "offline";
  if (!status.leaseAvailable) return "busy";
  return "ready";
}
module.exports = { planBatch, classifyDevice };
