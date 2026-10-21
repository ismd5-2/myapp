"use strict";
const ID = /^[a-z][a-z0-9_-]{2,63}$/,
  DEVICE = /^[a-f0-9]{24}$/i,
  UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function invalid() {
  const error = new Error("ANDROID_ORCHESTRATION_INVALID");
  error.code = "ANDROID_ORCHESTRATION_INVALID";
  throw error;
}
function planBatch(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(
      k =>
        ![
          "scriptId",
          "revision",
          "devices",
          "maxParallel",
          "requestId",
          "continuous",
          "offlinePolicy",
          "startWhen"
        ].includes(k)
    ) ||
    typeof input.scriptId !== "string" ||
    !ID.test(input.scriptId) ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 1 ||
    !Array.isArray(input.devices) ||
    !input.devices.length ||
    !Number.isSafeInteger(input.maxParallel) ||
    input.maxParallel < 1 ||
    input.maxParallel > 3 ||
    (input.requestId !== undefined && (typeof input.requestId !== "string" || !UUID.test(input.requestId))) ||
    (input.continuous !== undefined && typeof input.continuous !== "boolean") ||
    (input.offlinePolicy !== undefined && !["skip", "wait"].includes(input.offlinePolicy)) ||
    (input.startWhen !== undefined && !["now", "next_online"].includes(input.startWhen))
  )
    invalid();
  const devices = input.devices.map(value => {
    if (typeof value !== "string" || !DEVICE.test(value)) invalid();
    return value.toLowerCase();
  });
  if (new Set(devices).size !== devices.length) invalid();
  return Object.freeze({
    scriptId: input.scriptId,
    revision: input.revision,
    devices: Object.freeze(devices),
    maxParallel: Math.min(input.maxParallel, devices.length),
    continuous: input.continuous !== false,
    offlinePolicy: input.offlinePolicy || "wait",
    startWhen: input.startWhen || "now",
    ...(input.requestId ? { requestId: input.requestId.toLowerCase() } : {})
  });
}
function classifyDevice(status) {
  if (
    !status ||
    typeof status !== "object" ||
    Array.isArray(status) ||
    Object.keys(status).some(k => !["online", "authorized", "leaseAvailable"].includes(k)) ||
    ["online", "authorized", "leaseAvailable"].some(k => typeof status[k] !== "boolean")
  )
    invalid();
  if (!status.authorized) return "denied";
  if (!status.online) return "offline";
  if (!status.leaseAvailable) return "busy";
  return "ready";
}
module.exports = { planBatch, classifyDevice };
