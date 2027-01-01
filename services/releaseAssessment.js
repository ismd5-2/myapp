"use strict";

// GitHub's workflow conclusion and the local activation receipt answer different
// questions. Do not derive one from the other, or merge attempts by commit.
const sha = /^[a-f0-9]{40}$/;
const statuses = new Map(
  Object.entries({
    no_app_changes: "skipped",
    up_to_date: "skipped",
    deployed: "success",
    rolled_back: "rolled_back",
    rollback_unverified: "blocked",
    recovery_required: "blocked",
    post_verification_pending: "blocked",
    recovery_coordinator_pending: "blocked",
    success_unverified: "blocked",
    scope_blocked: "blocked"
  })
);

function assess(run, source) {
  const host = run.host;
  const bound =
    host?.version === 1 &&
    host.environment === "production" &&
    [run.repositoryId, run.runId, run.attempt].every(n => Number.isSafeInteger(n) && n > 0) &&
    typeof run.repository === "string" &&
    run.repository.length > 0 &&
    (!source || (source.repositoryId === run.repositoryId && source.repository === run.repository)) &&
    host.repositoryId === run.repositoryId &&
    host.repository === run.repository &&
    host.runId === run.runId &&
    host.attempt === run.attempt &&
    sha.test(run.sha) &&
    host.sha === run.sha &&
    host.targetSha === run.sha &&
    sha.test(host.baselineSha) &&
    Number.isFinite(Date.parse(host.observedAt));
  const expected = ["no_app_changes", "rolled_back"].includes(host?.phase) ? host.baselineSha : run.sha;
  const later = run.reconciledRuntime;
  const reconciled =
    bound &&
    host.phase === "post_verification_pending" &&
    run.outcome === "deployed" &&
    later?.image === host.runtime?.image &&
    Date.parse(later?.verifiedAt) >= Date.parse(host.observedAt);
  const runtime = reconciled ? later : host?.runtime;
  const verified =
    bound &&
    runtime?.state === "VERIFIED" &&
    runtime.deployedSha === expected &&
    /^sha256:[a-f0-9]{64}$/.test(runtime.image);
  // A later receipt can only reconcile this target, with the original image.
  // Retain the time of the actual observation separately from GitHub's status.
  const completed = run.status === "completed";
  const deployed =
    verified &&
    (host.phase === "deployed" || reconciled) &&
    host.deploymentPerformed === true &&
    run.conclusion === "success" &&
    completed;
  let outcome = run.outcome;
  if (completed && ((outcome === "deployed" && !deployed) || (!outcome && run.conclusion === "success")))
    outcome = "success_unverified";
  if (completed && outcome === "rolled_back" && (!verified || host.phase !== "rolled_back"))
    outcome = "rollback_unverified";
  const status = completed
    ? statuses.get(outcome) || (run.conclusion === "cancelled" ? "cancelled" : "failed")
    : run.status === "in_progress"
      ? "running"
      : "queued";
  const coordinator = run.outcome === "recovery_coordinator_pending";
  return {
    status,
    outcome,
    bound,
    observedAt: bound ? (reconciled ? later.verifiedAt : host.observedAt) : null,
    observedSha: bound && sha.test(runtime?.deployedSha || "") ? runtime.deployedSha : null,
    activation: verified
      ? host.phase === "rolled_back"
        ? "restored"
        : expected === run.sha
          ? "verified"
          : "unchanged"
      : "unverified",
    coordinator,
    eligibleHistory: Boolean(deployed && outcome === "deployed"),
    backupId: bound && typeof host.backupId === "string" ? require("./backupFormat").safeBackupId(host.backupId) : null
  };
}

function describe(snapshot) {
  if (!Array.isArray(snapshot?.runs)) return snapshot;
  const { recovery: event, ...base } = snapshot;
  const runs = snapshot.runs.map(run => ({ ...run, assessment: assess(run, snapshot) }));
  const result = { ...base, runs };
  if (
    !event ||
    event.repository !== base.repository ||
    event.repositoryId !== base.repositoryId ||
    !Number.isSafeInteger(event.runId) ||
    !Number.isSafeInteger(event.attempt) ||
    !sha.test(event.targetSha) ||
    !sha.test(event.baselineSha) ||
    event.targetSha === event.baselineSha ||
    !Number.isFinite(Date.parse(event.observedAt)) ||
    !/^[a-f0-9]{32}$/.test(event.transaction)
  )
    return result;
  const matching = runs.find(run => run.runId === event.runId && run.attempt === event.attempt);
  if (
    matching &&
    (matching.sha !== event.targetSha ||
      matching.repositoryId !== event.repositoryId ||
      matching.repository !== event.repository)
  )
    return result;
  const busy = runs.some(run => run.assessment.status === "running");
  const stale = !busy && Date.now() - Date.parse(event.observedAt) > 180000;
  result.recovery = { ...event, stale, alert: stale || event.alert === true };
  return result;
}

async function rollback(check, db) {
  const { parseManifest, compare } = require("./backupHostPreview");
  const sha = require("./releaseIdentity").current().releaseSha;
  const impact = check.impact;
  let migration = "unknown";
  const bound = impact && impact.targetSha === check.target && sha && sha === impact.baselineSha;
  const files = bound ? parseManifest(impact.migrations) : null;
  if (files && db) {
    const records = await db.collection("coremigrations").find({}).limit(10001).toArray();
    migration = compare(files, records);
  }
  const blocker =
    impact && !bound
      ? "rollback_context_changed"
      : !["compatible", "unknown"].includes(migration)
        ? "rollback_migration_incompatible"
        : null;
  return {
    target: check.target,
    eligible: !blocker,
    blocker,
    migration,
    baselineSha: bound ? sha : null,
    counts: bound ? impact.counts : null
  };
}

async function safety() {
  const [jobs, lock, space, dispatch] = await Promise.all([
    require("./backupControl").jobs(),
    require("./operationLock").active(),
    require("node:fs/promises")
      .statfs(require("./backup").BACKUP_ROOT)
      .catch(() => null),
    require("./recoveryDispatch").held()
  ]);
  const blocking = jobs.find(job =>
    ["recovery_required", "queued", "preflight", "running", "applying", "rolling_back"].includes(job.status)
  );
  return {
    checkedAt: new Date().toISOString(),
    backupFreeBytes: space ? space.bavail * space.bsize : null,
    blocker:
      blocking?.status === "recovery_required"
        ? "rescue"
        : dispatch
          ? "dispatch_held"
          : blocking || lock
            ? "backup_busy"
            : null
  };
}
module.exports = { assess, describe, rollback, safety };
