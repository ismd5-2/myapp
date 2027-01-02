"use strict";
const { z } = require("zod");
const { assess } = require("../releaseAssessment");
const stamp = z.iso.datetime().nullable(),
  sha = z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .nullable(),
  num = z.number().nonnegative().nullable();
const iso = value => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const hash = value => (typeof value === "string" && /^[0-9a-f]{40}$/.test(value) ? value : null);
const count = value => (Number.isFinite(value) && value >= 0 ? value : null);
const timely = (time, now, ms) => !!time && Date.parse(time) <= now && Date.parse(time) >= now - ms;
const deployment = z.strictObject({
  state: z.enum(["verified", "mismatch", "incomplete", "unready"]),
  runId: num,
  attempt: num,
  expectedSha: sha,
  runtimeSha: sha,
  activationVerified: z.boolean(),
  receiptAt: stamp,
  observedAt: stamp,
  ready: z.boolean().nullable(),
  expectedReporters: num,
  matchedReporters: num,
  conflictingReporters: num
});
function verify({ run, source, runtime, health, rows, expected, now, ttl }) {
  const same =
    !!source?.repository && run?.repositoryId === source.repositoryId && run.repository === source.repository;
  const proof = same ? assess(run, source) : null;
  const receiptAt = iso(proof?.observedAt);
  const expectedSha = same ? hash(run.sha) : null;
  const runtimeSha = hash(runtime.releaseSha);
  const observedAt = iso(health.timestamp);
  const ready = timely(observedAt, now, 30000) && typeof health.ready === "boolean" ? health.ready : null;
  const activationVerified = !!(expectedSha && proof?.eligibleHistory && receiptAt && Date.parse(receiptAt) <= now);
  const fresh = rows.filter(
    r => timely(iso(r.measuredAt), now, ttl) && r.summary?.release?.environment === runtime.environment
  );
  const valid = fresh.map(r => hash(r.summary.release.releaseSha)).filter(Boolean);
  const matched = valid.filter(value => value === expectedSha).length;
  const conflict = expectedSha ? valid.length - matched : 0;
  const configured = Number.isSafeInteger(expected) && expected > 0 && expected <= 64 ? expected : null;
  let state = "incomplete";
  if (expectedSha && runtimeSha && (expectedSha !== runtimeSha || conflict)) state = "mismatch";
  else if (ready === false) state = "unready";
  else if (
    activationVerified &&
    runtimeSha === expectedSha &&
    runtime.environment === "production" &&
    runtime.source !== "editor" &&
    ready &&
    configured &&
    rows.length <= 64 &&
    fresh.length === configured &&
    matched === configured &&
    fresh.every(r => r.summary.release.source !== "editor" && Date.parse(r.measuredAt) >= Date.parse(receiptAt))
  )
    state = "verified";
  return deployment.parse({
    state,
    expectedSha,
    runtimeSha,
    runId: same ? count(run.runId) : null,
    attempt: same ? count(run.attempt) : null,
    observedAt,
    ready,
    receiptAt,
    activationVerified,
    expectedReporters: configured,
    matchedReporters: matched,
    conflictingReporters: conflict
  });
}
// Do not signal maintenance, publish or start an update poll during a read.
async function production() {
  const [source, snapshot] = await Promise.all([
    require("../githubRepository").current(),
    require("../systemUpdates")
      .run("production-status")
      .catch(() => null)
  ]);
  if (
    !source?.repositoryId ||
    !source.repository ||
    snapshot?.repositoryId !== source.repositoryId ||
    snapshot.repository !== source.repository ||
    snapshot.error ||
    snapshot.transportError ||
    !Array.isArray(snapshot.runs)
  )
    return null;
  return require("../releaseAssessment").describe(snapshot);
}
async function deployed(user, args, now) {
  const [snapshot, source, rows] = await Promise.all([
    production(),
    require("../githubRepository").current(),
    require("../../models/ClusterCapacityNode")
      .find({})
      .select("measuredAt summary.release")
      .sort({ measuredAt: -1 })
      .limit(65)
      .maxTimeMS(1500)
      .lean()
  ]);
  const run =
    snapshot &&
    !snapshot.transportError &&
    !snapshot.error &&
    source &&
    source.repositoryId === snapshot.repositoryId &&
    source.repository === snapshot.repository
      ? snapshot.runs?.find(r => r.runId === args.runId && r.attempt === args.attempt)
      : null;
  return verify({
    run,
    source,
    rows,
    runtime: require("../releaseIdentity").current(),
    health: require("../health").ready(),
    expected: Number(process.env.CLUSTER_EXPECTED_NODES || 1),
    now: Math.max(now, Date.now()),
    ttl: require("../clusterCapacity").STALE_MS
  });
}
const point = z.strictObject({
  state: z.enum(["not_configured", "unavailable", "missing", "untested", "failed", "stale", "verified"]),
  latestAt: stamp,
  ageHours: num,
  checkedAt: stamp,
  pointAt: stamp,
  drillMs: num,
  matchesLatest: z.boolean(),
  meetsRpo: z.boolean().nullable()
});
const recovery = z.strictObject({
  checkedAt: stamp,
  rpoHours: num,
  rtoMinutes: num,
  local: point,
  offsite: point,
  serviceRto: z.enum(["unknown", "lab", "met", "exceeded"]),
  serviceMinutes: num,
  ready: z.boolean().nullable()
});
function store(row, remote) {
  const record = row?.evidence;
  const unavailable = !row || row.error;
  const matchesLatest = !!(
    !unavailable &&
    row.latest?.id &&
    record?.status === "success" &&
    record.source === (remote ? "offsite" : "local") &&
    (record.backupId ?? record.id) === row.latest.id &&
    (remote ? row.enabled && row.configured && row.state === "verified" : row.verified === true)
  );
  const meetsRpo = matchesLatest ? row.rpoMet === true : null;
  const state = unavailable
    ? "unavailable"
    : remote && (!row.enabled || !row.configured)
      ? "not_configured"
      : !row.latest
        ? "missing"
        : matchesLatest
          ? meetsRpo
            ? "verified"
            : "stale"
          : record?.status === "failed" &&
              record.source === (remote ? "offsite" : "local") &&
              record.backupId === row.latest.id
            ? "failed"
            : "untested";
  return {
    state,
    latestAt: iso(remote ? row?.latest?.at : row?.latest?.createdAt),
    ageHours: count(remote ? (matchesLatest ? row?.ageHours : null) : row?.latest?.ageHours),
    checkedAt: iso(record?.checkedAt),
    pointAt: iso(record?.recoveryCreatedAt),
    drillMs: count(record?.durationMs),
    matchesLatest,
    meetsRpo
  };
}
function recoveryReport(data) {
  const full = data?.operations?.serviceRto;
  const measured = full?.state === "measured" && typeof full.met === "boolean" && count(full.minutes) !== null;
  const local = store(data?.local, false),
    offsite = store(data?.offsite, true);
  return recovery.parse({
    checkedAt: iso(data?.checkedAt),
    rpoHours: count(data?.targets?.rpoHours),
    rtoMinutes: count(data?.targets?.rtoMinutes),
    local,
    offsite,
    serviceRto: measured ? (full.met ? "met" : "exceeded") : full?.state === "lab" ? "lab" : "unknown",
    serviceMinutes: measured ? full.minutes : null,
    ready: data
      ? data.operations?.state === "ready" &&
        local.meetsRpo === true &&
        offsite.meetsRpo === true &&
        measured &&
        full.met
      : null
  });
}
function install(add) {
  add(
    "deployment_verify",
    ["system.read", "updates.read", "tasks.read", "capacity.read", "loadbalancer.read"],
    "Compare a production run and attempt to its host receipt, serving SHA and capacity reporters. Coverage is by reporter, not physical machine.",
    z.strictObject({ runId: z.number().int().positive(), attempt: z.number().int().positive() }),
    deployment,
    deployed
  );
  add(
    "backup_recovery_readiness",
    ["backups.read", "backups.verify"],
    "Read disaster recovery evidence from both stores. Isolated drill time does not prove service RTO.",
    z.strictObject({}),
    recovery,
    async () =>
      recoveryReport(
        await require("../disasterRecovery")
          .status({ readOnly: true })
          .catch(() => null)
      )
  );
}
module.exports = { install, verify, recoveryReport, production, deployed };
