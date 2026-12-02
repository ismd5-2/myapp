"use strict";
// Separate host-controlled opt-in: generic retention/config updates cannot enable backup destruction.
const AppError = require("./appError");
const DAY = 86400000;
const MAX_SCAN = 1000;
const MAX_ATTEMPTS = 5;
const KINDS = ["local", "r2"];
function policy(kind, env = process.env) {
  if (!KINDS.includes(kind)) throw new AppError(400, "errors.validation");
  const prefix = "BACKUP_TRASH_" + kind.toUpperCase() + "_";
  const mode = env[prefix + "MODE"] || "off";
  const days = Number(env[prefix + "DAYS"] || 90);
  const scope = kind === "r2" ? env.BACKUP_TRASH_R2_SCOPE || "" : "";
  const valid =
    ["off", "preview", "auto"].includes(mode) &&
    Number.isInteger(days) &&
    days >= 30 &&
    days <= 3650 &&
    (kind !== "r2" || mode !== "auto" || /^[a-f0-9]{64}$/.test(scope));
  return { mode: valid ? mode : "off", days: valid ? days : 90, valid, scope };
}
function eligible(row, days, now = Date.now()) {
  const at = new Date(row.deletedAt || "invalid").getTime();
  return !row.purgePending && row.purgeAllowed === true && Number.isFinite(at) && now - at >= days * DAY;
}
function assertEligible(kind, row, scope) {
  const p = policy(kind);
  if (
    p.mode !== "auto" ||
    !eligible(row, p.days) ||
    (kind === "r2" && (scope !== p.scope || row.scope !== p.scope)) ||
    (kind === "local" && Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1)
  )
    throw new AppError(409, "admin.backup_busy");
}
async function scan(kind) {
  if (kind === "r2") {
    const offsite = require("./backupOffsite");
    if (offsite.settings().provider !== "cloudflare-r2") return { rows: [], supported: false };
    const result = await offsite.retentionRows();
    return { ...result, supported: true, truncated: false };
  }
  const local = require("./backupTrash");
  if (Number(process.env.CLUSTER_EXPECTED_NODES || 1) !== 1) return { rows: [], supported: false };
  const rows = [];
  let cursor = null;
  do {
    const page = await local.retentionPage({ limit: 100, cursor });
    rows.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && rows.length < MAX_SCAN);
  return { rows, supported: true, truncated: !!cursor };
}
async function evaluate(kind, { execute = false, assert = () => {}, report = async () => {} } = {}) {
  const p = policy(kind);
  const result = {
    kind,
    mode: p.mode,
    days: p.days,
    valid: p.valid,
    maxAttempts: MAX_ATTEMPTS,
    scanned: 0,
    ageEligible: 0,
    pendingManual: 0,
    deleted: 0,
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
  const inventory = await scan(kind);
  result.supported = inventory.supported;
  result.truncated = !!inventory.truncated;
  if (kind === "r2") {
    result.scope = inventory.scope || null;
    result.scopeMatches = !!inventory.scope && p.scope === inventory.scope;
  }
  result.scanned = inventory.rows.length;
  result.pendingManual = inventory.rows.filter(row => row.purgePending).length;
  const candidates = inventory.rows
    .filter(row => eligible(row, p.days))
    .sort((a, b) => new Date(a.deletedAt) - new Date(b.deletedAt));
  result.ageEligible = candidates.length;
  if (!execute || p.mode !== "auto") return result;
  if (!inventory.supported || result.truncated || (kind === "r2" && !result.scopeMatches)) {
    result.failed = 1;
    result.reason = !inventory.supported ? "unsupported_topology" : result.truncated ? "scan_limit" : "scope_mismatch";
    return result;
  }
  const service = kind === "local" ? require("./backupTrash") : require("./backupOffsite");
  const batch = candidates.slice(0, MAX_ATTEMPTS);
  const progress = { total: batch.length, unit: "items", stage: kind === "r2" ? "retention_r2" : "retention_local" };
  await report({ ...progress, completed: 0 });
  for (const row of batch) {
    assert();
    try {
      assertEligible(kind, row, inventory.scope);
      await service.retentionPurge(row, assert);
      result.deleted++;
      result.items.push({ id: row.id, status: "purged" });
    } catch (error) {
      const blocked = [400, 403, 404, 409].includes(error.statusCode);
      result[blocked ? "blocked" : "failed"]++;
      result.items.push({
        id: row.id,
        status: blocked ? "blocked" : "failed",
        reason: error.i18nKey || "errors.internal"
      });
      // Stop on an unexpected or ambiguous outcome, rather than advancing to other backups.
      if (!blocked) {
        await report({ ...progress, completed: result.items.length });
        break;
      }
    }
    await report({ ...progress, completed: result.items.length });
  }
  return result;
}
async function preview(req, kind) {
  const permissions = require("./adminPermissions");
  if (!permissions.can(req.user, "backups.read") || !permissions.can(req.user, "trash.read"))
    throw new AppError(403, "errors.forbidden");
  await require("./config").refresh();
  return evaluate(kind);
}
async function run(options = {}) {
  const results = {};
  for (const kind of KINDS) {
    options.assert?.();
    try {
      results[kind] = await evaluate(kind, { execute: true, assert: options.assert, report: options.report });
    } catch (error) {
      results[kind] = { kind, failed: 1, reason: error.i18nKey || "errors.internal" };
    }
  }
  return results;
}
module.exports = { policy, eligible, assertEligible, preview, run, evaluate };
