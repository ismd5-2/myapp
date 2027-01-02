"use strict";
/** Durable owner-configured resource limits. Package replacement never overwrites policy. 0 means no quota. */
const Model = require("../../models/AddonLimitPolicy");
const AppError = require("../appError");
const cache = require("../cache");
const context = new (require("node:async_hooks").AsyncLocalStorage)();
let records = new Map();
let initialized = false;
let refreshSequence = 0,
  appliedSequence = 0;
const definitions = {
  uploadBytes: ["bytes", 32 * 1024 * 1024],
  bodyBytes: ["bytes", 4 * 1024 * 1024],
  responseBytes: ["bytes", 2 * 1024 * 1024],
  runtimeMs: ["ms", 30000],
  workerMemoryMb: ["MiB", 64],
  maxConcurrent: ["count", 4],
  nodeConcurrency: ["count", 8],
  hostCalls: ["count", 30],
  networkRequests: ["count", 20],
  jobsPerMinute: ["count", 10],
  cronEntries: ["count", 3],
  jobHandlers: ["count", 8],
  storageBytes: ["bytes", 64 * 1024],
  requestsPerMinute: ["count", 90],
  storageKeys: ["count", 100],
  fileMaxBytes: ["bytes", 10 * 1024 * 1024],
  storageMaxBytes: ["bytes", 100 * 1024 * 1024],
  fileMaxItems: ["count", 200],
  folderDepth: ["count", 8],
  lifecycleMs: ["ms", 30000],
  shutdownMs: ["ms", 5000],
  stdoutBytes: ["bytes", 4096],
  externalRuntimeMs: ["ms", 630000]
};
function scope(value) {
  if (value !== "*" && !/^[a-z][a-z0-9-]{2,49}$/.test(value || "")) throw new AppError(400, "addon_limits.invalid");
  return value;
}
function values(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "addon_limits.invalid");
  const result = Object.create(null);
  for (const [key, value] of Object.entries(input)) {
    if (
      !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(key) ||
      ["constructor", "prototype", "__proto__"].includes(key) ||
      !Number.isSafeInteger(value) ||
      value < 0
    )
      throw new AppError(400, "addon_limits.invalid");
    result[key] = value;
  }
  return result;
}
async function refresh() {
  const sequence = ++refreshSequence;
  const rows = await Model.find().lean();
  if (sequence < appliedSequence) return;
  appliedSequence = sequence;
  records = new Map(rows.map(row => [row._id, row]));
  initialized = true;
}
async function init() {
  if (!initialized) await refresh();
}
// Both save and refresh replace the map, so nested calls can pin the original
// policies without copying all addon records or sharing an actor's role.
function withSnapshot(user, action, measurement) {
  const snapshot = context.getStore()?.snapshot || records;
  return context.run({ user, measurement, snapshot }, action);
}
function resolve(manifest = {}, defaults = {}, actor = context.getStore()?.user) {
  const policies = context.getStore()?.snapshot || records;
  const role = actor?.role === "admin" ? "admin" : "standard";
  const declared = Object.fromEntries(
    (manifest.limits || []).map(item => [
      item.key,
      role === "admin" && item.adminDefault !== undefined ? item.adminDefault : item.default
    ])
  );
  return {
    ...defaults,
    ...declared,
    ...(policies.get("*")?.[role] || {}),
    ...(policies.get(manifest.id)?.[role] || {})
  };
}
function number(manifest, key, fallback, actor) {
  return resolve(manifest, { [key]: fallback }, actor)[key];
}
const exceeds = (value, limit) => limit > 0 && value > limit;
function describe(manifest = {}) {
  const keys = new Map(Object.entries(definitions).map(([key, [unit, value]]) => [key, { key, unit, default: value }]));
  for (const item of manifest.limits || []) keys.set(item.key, { ...item });
  for (const id of ["*", manifest.id])
    for (const role of ["standard", "admin"])
      for (const key of Object.keys(records.get(id)?.[role] || {}))
        if (!keys.has(key)) keys.set(key, { key, unit: "count", default: 0 });
  const row = records.get(manifest.id || "*");
  const defaults = require("./governance").defaults(manifest);
  return {
    id: manifest.id || "*",
    revision: row?.revision || 0,
    standard: row?.standard || {},
    admin: row?.admin || {},
    catalog: [...keys.values()],
    effective: {
      standard: resolve(manifest, defaults, { role: "user" }),
      admin: resolve(manifest, defaults, { role: "admin" })
    }
  };
}
async function save(id, input, actor, req) {
  scope(id);
  if (actor?.role !== "admin") throw new AppError(403, "errors.forbidden");
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "addon_limits.invalid");
  const patch = { standard: values(input.standard), admin: values(input.admin) };
  await init();
  const audit = await require("../audit").record(req, {
    action: "addon.limits.requested",
    resource: "addon",
    target: id,
    metadata: { revision: input.revision, ...patch }
  });
  if (!audit) throw new AppError(503, "addons.audit_failed");
  let changed;
  try {
    changed = await Model.findOneAndUpdate(
      { _id: id, revision: input.revision },
      { $set: { ...patch, updatedBy: actor._id }, $inc: { revision: 1 } },
      { upsert: input.revision === 0, returnDocument: "after", runValidators: true }
    ).lean();
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "errors.conflict");
    throw error;
  }
  if (!changed) throw new AppError(409, "errors.conflict");
  appliedSequence = ++refreshSequence;
  records = new Map(records).set(id, changed);
  initialized = true;
  cache.clear("addon-limits");
  require("../realtime").emitLocalRoles(["admin", "moderator", "user"], "addons:limits-changed", {
    id,
    revision: changed.revision
  });
  await require("../audit").record(req, {
    action: "addon.limits.saved",
    resource: "addon",
    target: id,
    metadata: { revision: changed.revision, ...patch }
  });
  return changed;
}
cache.configure("addon-limits", { ttlMs: 0, maxEntries: 2 });
cache.registerRebuilder("addon-limits", refresh, 20);
module.exports = {
  init,
  refresh,
  withSnapshot,
  resolve,
  number,
  describe,
  save,
  scope,
  values,
  exceeds,
  definitions,
  context,
  upper: (manifest, key, fallback, actor) => number(manifest, key, fallback, actor) || Infinity
};
