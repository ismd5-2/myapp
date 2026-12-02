"use strict";
// Host-only opt-in; pin the active destination even for Local.
const crypto = require("node:crypto");
const AppError = require("./appError");
const storage = require("./storage");
const DAY = 86400000;
const MAX_ATTEMPTS = 5;
const MAX_SCAN = 1000;
function policy(env = process.env) {
  const mode = env.MEDIA_TRASH_MODE || "off";
  const days = Number(env.MEDIA_TRASH_DAYS || 90);
  const scope = env.MEDIA_TRASH_SCOPE || "";
  const valid =
    ["off", "preview", "auto"].includes(mode) &&
    Number.isInteger(days) &&
    days >= 30 &&
    days <= 3650 &&
    (mode !== "auto" || /^[a-f0-9]{64}$/.test(scope));
  return { mode: valid ? mode : "off", days: valid ? days : 90, scope, valid };
}
function scope(settings) {
  if (settings.driver === "local")
    return crypto
      .createHash("sha256")
      .update(JSON.stringify(["local", storage.ROOT, settings.localGeneration || ""]))
      .digest("hex");
  if (require("./studioAssetS3Trash").supported(settings)) return require("./studioAssetS3Trash").scope(settings);
  throw new AppError(409, "storage.conflict");
}
function pending(row) {
  return !!row.purgePending || ["archiving", "restoring", "purging"].includes(row.state);
}
function eligible(row, settings, days, now = Date.now()) {
  const at = Date.parse(row.deletedAt);
  return (
    !pending(row) &&
    row.purgeAllowed === true &&
    Number.isFinite(at) &&
    now - at >= days * DAY &&
    (settings.driver === "local"
      ? row.generation === (settings.localGeneration || "") && !row.state
      : row.state === "quarantined" && row.scope === scope(settings))
  );
}
function assertEligible(settings, row) {
  const p = policy();
  if (
    p.mode !== "auto" ||
    Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1 ||
    p.scope !== scope(settings) ||
    !eligible(row, settings, p.days)
  )
    throw new AppError(409, "storage.conflict");
}
function assertCurrent(settings, snapshot, row) {
  assertEligible(settings, snapshot);
  for (const key of ["id", "name", "hash", "bytes", "deletedAt", "generation", "scope", "state"]) {
    if (snapshot[key] !== row[key]) throw new AppError(409, "storage.source_changed");
  }
  assertEligible(settings, { ...row, purgeAllowed: true });
}
async function evaluate({ execute = false, assert = () => {}, report = async () => {} } = {}) {
  const p = policy();
  const result = {
    mode: p.mode,
    days: p.days,
    valid: p.valid,
    maxAttempts: MAX_ATTEMPTS,
    scanned: 0,
    ageEligible: 0,
    pendingManual: 0,
    deleted: 0,
    bytes: 0,
    blocked: 0,
    failed: 0,
    items: []
  };
  if (execute && p.mode === "off") {
    if (!p.valid) {
      result.failed = 1;
      result.reason = "invalid_policy";
    }
    return result;
  }
  assert();
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1) {
    result.supported = false;
    if (execute && p.mode === "auto") {
      result.failed = 1;
      result.reason = "unsupported_topology";
    }
    return result;
  }
  const service = require("./studioAssetTrash");
  const { rows, settings } = await service.retentionInventory();
  assert();
  result.driver = settings.driver;
  result.scope = scope(settings);
  result.scopeMatches = result.scope === p.scope;
  result.supported = true;
  result.scanned = rows.length;
  result.truncated = rows.length > MAX_SCAN;
  result.pendingManual = rows.filter(pending).length;
  const candidates = rows
    .filter(row => eligible(row, settings, p.days))
    .sort((a, b) => Date.parse(a.deletedAt) - Date.parse(b.deletedAt) || a.id.localeCompare(b.id));
  result.ageEligible = candidates.length;
  if (!execute || p.mode !== "auto") return result;
  if (!result.scopeMatches || result.truncated) {
    result.failed = 1;
    result.reason = result.truncated ? "scan_limit" : "scope_mismatch";
    return result;
  }
  const batch = candidates.slice(0, MAX_ATTEMPTS);
  const progress = { total: batch.length, unit: "items", stage: "retention_media" };
  await report({ ...progress, completed: 0 });
  for (const row of batch) {
    assert();
    try {
      assertEligible(settings, row);
      const removed = await service.retentionPurge(row, assert);
      result.deleted++;
      result.bytes += removed.bytes;
      result.items.push({ id: row.id, status: "purged" });
    } catch (error) {
      // Only known non-destructive denials are skipped. Ambiguous failures stop this run.
      const blocked =
        error.statusCode === 409 && ["storage.reference_changed", "storage.grace_required"].includes(error.i18nKey);
      result[blocked ? "blocked" : "failed"]++;
      result.items.push({
        id: row.id,
        status: blocked ? "blocked" : "failed",
        reason: error.i18nKey || "errors.internal"
      });
      if (!blocked) {
        await report({ ...progress, completed: result.items.length });
        break;
      }
    }
    await report({ ...progress, completed: result.items.length });
  }
  return result;
}
async function preview(req) {
  const permissions = require("./adminPermissions");
  if (!permissions.can(req.user, "layout.read") || !permissions.can(req.user, "trash.read"))
    throw new AppError(403, "errors.forbidden");
  return evaluate();
}
async function run(options = {}) {
  try {
    return await evaluate({ execute: true, assert: options.assert, report: options.report });
  } catch (error) {
    return { failed: 1, reason: error.i18nKey || "errors.internal" };
  }
}
module.exports = { policy, scope, eligible, assertEligible, assertCurrent, preview, run, evaluate };
