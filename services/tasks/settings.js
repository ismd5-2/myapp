"use strict";
const Model = require("../../models/TaskCenterSettings");
const AppError = require("../appError");
const VALUES = Object.freeze({
  successRetentionDays: Object.freeze([7, 14, 30, 60, 90]),
  failedRetentionDays: Object.freeze([30, 60, 90, 180, 365]),
  criticalRetentionDays: Object.freeze([90, 180, 365, -1]),
  logRetentionDays: Object.freeze([7, 14, 30, 60, 90]),
  notificationCooldownSeconds: Object.freeze(
    Array.from({ length: 15 }, (_, index) => (index + 1) * 900).filter(value => value <= 86400)
  )
});
const PROTECTION_KEYS = Object.freeze([
  "protectActiveTasks",
  "protectUnresolvedBlockedTasks",
  "protectUnreconciledJournal"
]);
const DEFAULTS = Object.freeze({
  successRetentionDays: 30,
  failedRetentionDays: 90,
  criticalRetentionDays: 180,
  logRetentionDays: 14,
  protectActiveTasks: true,
  protectUnresolvedBlockedTasks: true,
  protectUnreconciledJournal: true,
  autoPurgeEnabled: false,
  notificationsEnabled: false,
  notificationCooldownSeconds: 900
});
function serialize(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  const out = { ...DEFAULTS };
  for (const [key, allowed] of Object.entries(VALUES)) {
    if (typeof source[key] === "number" && Number.isFinite(source[key]) && allowed.includes(source[key]))
      out[key] = source[key];
  }
  for (const key of PROTECTION_KEYS) out[key] = true;
  out.autoPurgeEnabled = false;
  out.notificationsEnabled = false;
  out.updatedAt = source.updatedAt || null;
  const version = Number(source.version);
  out.version = Number.isSafeInteger(version) && version > 0 ? version : 1;
  return out;
}
async function get() {
  const doc = await Model.findById("default").lean();
  return serialize(doc || {});
}
async function update(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  if (input.autoPurgeEnabled === true)
    throw Object.assign(new AppError(409, "errors.validation"), { code: "task_auto_purge_disabled_by_policy" });
  const allowed = new Set(Object.keys(DEFAULTS).filter(key => key !== "autoPurgeEnabled"));
  if (Object.keys(input).some(key => !allowed.has(key))) throw new AppError(400, "errors.validation");
  const update = {};
  for (const [key, allowedValues] of Object.entries(VALUES)) {
    if (input[key] === undefined) continue;
    const value = Number(input[key]);
    if (!allowedValues.includes(value)) throw new AppError(400, "errors.validation");
    update[key] = value;
  }
  for (const key of PROTECTION_KEYS) {
    if (input[key] === false)
      throw Object.assign(new AppError(409, "errors.validation"), { code: "task_safety_protection_required" });
    if (input[key] !== undefined && input[key] !== true) throw new AppError(400, "errors.validation");
    // Persist safety invariants on every write, including upgrades from old or
    // manually edited records. No settings client may turn these protections off.
    update[key] = true;
  }
  if (input.notificationsEnabled === true)
    throw Object.assign(new AppError(409, "errors.validation"), { code: "task_notifications_not_configured" });
  if (input.notificationsEnabled !== undefined && input.notificationsEnabled !== false)
    throw new AppError(400, "errors.validation");
  const doc = await Model.findByIdAndUpdate(
    "default",
    { $set: update, $setOnInsert: { _id: "default" }, $inc: { version: 1 } },
    { new: true, upsert: true, runValidators: true }
  ).lean();
  return serialize(doc);
}
module.exports = { get, update, DEFAULTS, VALUES };
