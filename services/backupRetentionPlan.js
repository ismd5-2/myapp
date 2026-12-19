"use strict";

const control = require("./backupControl");
const AppError = require("./appError");

// Preview and commit are separate leases. Rebuild the plan under the second
// lease rather than trusting a list of IDs or a storage destination from HTTP.
const windowMs = 10 * 60 * 1000;
const batch = 50;
function summary(plan) {
  const items = plan.candidates.slice(0, batch).map(({ id, bytes }) => ({ id, bytes }));
  return {
    items,
    bytes: items.reduce((n, row) => n + row.bytes, 0),
    replacement: plan.replacement,
    remaining: Math.max(0, plan.candidates.length - items.length),
    retained: plan.retained.slice(0, batch),
    retainedCount: plan.retained.length
  };
}

async function approve(req, location, keep, plan) {
  const body = req.body || {};
  const expiresAt = body.preview === true ? Date.now() + windowMs : body.expiresAt;
  const presentation = summary(plan);
  const payload = JSON.stringify({
    purpose: "backup-prune-v1",
    actor: String(req.user._id),
    location,
    keep,
    scope: plan.scope,
    calendar: !!plan.calendar,
    proof: plan.proof,
    expiresAt,
    presentation,
    identities: plan.candidates.slice(0, batch).map(row => row.identity)
  });
  if (body.preview === true) return { ...presentation, expiresAt, approval: control.mac(payload) };
  if (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() ||
    expiresAt > Date.now() + windowMs ||
    typeof body.approval !== "string" ||
    !control.authentic(payload, body.approval)
  )
    throw new AppError(409, "recovery_center.prune_changed");
  const receipt = await require("./audit").record(
    req,
    {
      action: "backup.prune_approved",
      resource: "backup",
      target: location,
      metadata: { keep, ids: presentation.items.map(row => row.id), replacement: plan.replacement }
    },
    { strict: true }
  );
  if (!receipt) throw new AppError(503, "errors.service_unavailable");
  return null;
}

async function execute(req, location, keep) {
  return require("./operationLock").run("prune-" + location, async lease => {
    const current = plan => approve(req, location, keep, plan);
    return location === "local"
      ? require("./backup").reviewPrune(keep, lease.assert, current)
      : require("./backupOffsite").pruneUnlocked(keep, undefined, lease.assert, current);
  });
}
module.exports = { batch, approve, execute, summary };
