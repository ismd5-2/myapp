"use strict";
// Read-only signed telemetry. Never an input to CI routing, merge or release gates.
const fs = require("node:fs");
const crypto = require("node:crypto");
const repositories = require("./githubRepository");
const SNAPSHOT_SOURCE = "ismd5-ci-coordinator";
const LEGACY_SNAPSHOT_SOURCE = "quangit-ci-coordinator";
const knownSource = value => value === SNAPSHOT_SOURCE || value === LEGACY_SNAPSHOT_SOURCE;
const MAX_AGE = 300;
const phases = new Set([
  "queued",
  "blocked",
  "wait_runner",
  "provision",
  "reserved",
  "waiting_job",
  "running",
  "wait_ci",
  "review",
  "fallback_required",
  "finished",
  "stale",
  "expired",
  "worker_started"
]);
const roles = new Set(["admission", "ui"]);
const conclusions = new Set([
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "skipped",
  "neutral",
  "stale"
]);
const count = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const id = n => Number.isSafeInteger(n) && n > 0;
const timestamp = (n, now) => id(n) && n <= now && n >= now - 366 * 86400;
const assert = ok => {
  if (!ok) throw Error("ci_coordinator_snapshot_invalid");
};
function observerState(value) {
  if (value == null) return null;
  if (value.available !== true)
    return {
      available: false,
      reason: /^[a-z][a-z0-9_]{0,79}$/.test(value.reason || "") ? value.reason : "observer_desired_unavailable"
    };
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value.repository || "") ||
    !id(value.repositoryId) ||
    !id(value.ownerId) ||
    !["User", "Organization"].includes(value.ownerType) ||
    !["public", "private"].includes(value.visibility) ||
    !id(value.sourceRevision) ||
    (value.appRevision !== null && !id(value.appRevision)) ||
    !/^[a-f0-9]{64}$/.test(value.configDigest || "") ||
    !/^[1-9][0-9]{0,15}$/.test(value.appId || "") ||
    !/^[1-9][0-9]{0,15}$/.test(value.installationId || "")
  ) {
    return { available: false, reason: "observer_desired_unavailable" };
  }
  const fields = [
    "repository",
    "repositoryId",
    "ownerId",
    "ownerType",
    "visibility",
    "appId",
    "installationId",
    "appRevision",
    "sourceRevision",
    "configDigest"
  ];
  return { available: true, ...Object.fromEntries(fields.map(key => [key, value[key]])) };
}

function receiptCounts(receipts) {
  if (receipts === null) return null;
  assert(count(receipts?.total, 4096));
  const fields = ["pending", "running", "observed", "retired"];
  assert(fields.every(key => count(receipts[key], 128)));
  return { total: receipts.total, ...Object.fromEntries(fields.map(key => [key, receipts[key]])) };
}
const unitStatus = new Set(["active", "inactive", "failed", "activating", "deactivating", "reloading", "unknown"]);
const code = value => typeof value === "string" && /^[a-z][a-z0-9_-]{0,79}$/.test(value);
function normalizeObserver(x, now) {
  assert(knownSource(x.source) && timestamp(x.observedAt, now));
  assert(unitStatus.has(x.receiver));
  const context = observerState(x.context);
  assert(
    x.context === null
      ? x.repositoryId === null
      : context?.available === true &&
          x.repositoryId === context.repositoryId &&
          timestamp(x.context.verifiedAt, x.observedAt)
  );
  const scheduler = x.scheduler;
  assert(
    ["ok", "degraded"].includes(scheduler?.status) &&
      timestamp(scheduler.attemptedAt, x.observedAt) &&
      timestamp(scheduler.finishedAt, x.observedAt) &&
      scheduler.attemptedAt <= scheduler.finishedAt &&
      (scheduler.lastSuccessAt === null ||
        (timestamp(scheduler.lastSuccessAt, x.observedAt) && scheduler.lastSuccessAt <= scheduler.finishedAt)) &&
      code(scheduler.stage) &&
      (scheduler.reasonCode === null || code(scheduler.reasonCode)) &&
      (scheduler.retryAt === null || id(scheduler.retryAt)) &&
      (scheduler.runtimeSha === null || /^[a-f0-9]{40}$/.test(scheduler.runtimeSha)) &&
      [scheduler.remaining, scheduler.quarantined, scheduler.historical].every(n => n === null || count(n, 256))
  );
  const service = x.schedulerUnit;
  assert(
    unitStatus.has(service?.active) &&
      code(service.sub) &&
      code(service.result) &&
      (service.exit === null || count(service.exit, 255))
  );
  const timer = x.timer;
  assert(unitStatus.has(timer?.active) && code(timer.sub) && code(timer.fileState));
  if (scheduler.status === "ok") {
    assert(
      context?.available &&
        scheduler.lastSuccessAt === scheduler.finishedAt &&
        scheduler.runtimeSha &&
        scheduler.reasonCode === null &&
        scheduler.stage === "complete"
    );
  }
  return {
    schema: 2,
    source: SNAPSHOT_SOURCE,
    observedAt: x.observedAt,
    repositoryId: x.repositoryId,
    context: context ? { ...context, verifiedAt: x.context.verifiedAt } : null,
    queue: [],
    recovery: null,
    vm: null,
    receiver: x.receiver,
    scheduler: Object.fromEntries(
      [
        "status",
        "attemptedAt",
        "finishedAt",
        "lastSuccessAt",
        "stage",
        "reasonCode",
        "retryAt",
        "runtimeSha",
        "remaining",
        "quarantined",
        "historical"
      ].map(key => [key, scheduler[key]])
    ),
    schedulerUnit: { active: service.active, sub: service.sub, result: service.result, exit: service.exit },
    timer: { active: timer.active, sub: timer.sub, fileState: timer.fileState },
    receipts: receiptCounts(x.receipts)
  };
}

function normalize(x, now = Math.floor(Date.now() / 1000), repositoryId = repositories.configured()?.repositoryId) {
  if (x?.schema === 2) return normalizeObserver(x, now);
  assert(
    x?.schema === 1 &&
      id(repositoryId) &&
      x.repositoryId === repositoryId &&
      knownSource(x.source) &&
      timestamp(x.observedAt, now)
  );
  assert(
    Array.isArray(x.queue) &&
      x.queue.length <= 32 &&
      (x.recovery === null || (Array.isArray(x.recovery) && x.recovery.length <= 20))
  );
  const keys = new Set();
  const queue = x.queue.map(e => {
    assert(
      roles.has(e.role) &&
        id(e.pr) &&
        id(e.run) &&
        id(e.attempt) &&
        phases.has(e.phase) &&
        timestamp(e.createdAt, x.observedAt)
    );
    assert(e.key === e.run + ":" + e.attempt && !keys.has(e.key));
    keys.add(e.key);
    assert(e.conclusion === null || conclusions.has(e.conclusion));
    assert(timestamp(e.lastObservedAt, x.observedAt) && e.lastObservedAt >= e.createdAt);
    return {
      key: e.key,
      role: e.role,
      pr: e.pr,
      run: e.run,
      attempt: e.attempt,
      phase: e.phase,
      createdAt: e.createdAt,
      lastObservedAt: e.lastObservedAt,
      conclusion: e.conclusion
    };
  });
  assert(["active", "inactive", "unknown"].includes(x.receiver));
  const recovery =
    x.recovery === null
      ? null
      : x.recovery.map(e => {
          assert(
            roles.has(e.role) &&
              id(e.pr) &&
              id(e.run) &&
              id(e.attempt) &&
              timestamp(e.issuedAt, x.observedAt) &&
              e.expiresAt === e.issuedAt + 120
          );
          assert(["queued_infrastructure", "startup_infrastructure"].includes(e.category));
          return {
            role: e.role,
            pr: e.pr,
            run: e.run,
            attempt: e.attempt,
            issuedAt: e.issuedAt,
            expiresAt: e.expiresAt,
            category: e.category
          };
        });
  assert(
    x.vm === null ||
      (["idle", "active", "review"].includes(x.vm?.state) && ["admission", "ui", "unknown", null].includes(x.vm.role))
  );
  assert(
    x.scheduler === null ||
      (["ok", "degraded"].includes(x.scheduler?.status) &&
        timestamp(x.scheduler.finishedAt, x.observedAt) &&
        (x.scheduler.remaining === null || count(x.scheduler.remaining, 256)) &&
        (x.scheduler.quarantined === null || count(x.scheduler.quarantined, 256)))
  );
  return {
    schema: 1,
    repositoryId,
    source: SNAPSHOT_SOURCE,
    observedAt: x.observedAt,
    queue,
    receiver: x.receiver,
    recovery,
    vm: x.vm === null ? null : { state: x.vm.state, role: x.vm.role },
    scheduler:
      x.scheduler === null
        ? null
        : {
            status: x.scheduler.status,
            finishedAt: x.scheduler.finishedAt,
            remaining: x.scheduler.remaining,
            quarantined: x.scheduler.quarantined
          },
    receipts: receiptCounts(x.receipts)
  };
}
function signedPayload(envelope, key, now, repositoryId) {
  assert(
    envelope?.schema === 1 &&
      typeof envelope.payload === "string" &&
      envelope.payload.length <= 65536 &&
      typeof envelope.signature === "string"
  );
  const payload = Buffer.from(envelope.payload, "base64"),
    signature = Buffer.from(envelope.signature, "base64");
  assert(
    payload.toString("base64") === envelope.payload &&
      signature.length === 64 &&
      signature.toString("base64") === envelope.signature
  );
  const pub = crypto.createPublicKey(key);
  assert(pub.asymmetricKeyType === "ed25519" && crypto.verify(null, payload, pub, signature));
  return normalize(JSON.parse(payload.toString("utf8")), now, repositoryId);
}
function boundedFile(file, max) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    assert(st.isFile() && st.size <= max && !(st.mode & 0o022));
    const b = Buffer.alloc(max + 1),
      n = fs.readSync(fd, b, 0, b.length, null);
    assert(n <= max);
    return b.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}
function report({ env = process.env, now = Math.floor(Date.now() / 1000), desired = null } = {}) {
  const expected = observerState(desired);
  const unavailable = (reason, details = {}) => ({
    available: false,
    reason,
    billingVerified: false,
    runtimeVerified: false,
    ...(expected ? { observerDesired: expected } : {}),
    ...details
  });
  if (env.CI_COORDINATOR_OBSERVE !== "true") return unavailable("disabled");
  try {
    const snapshot = signedPayload(
      JSON.parse(boundedFile(env.CI_COORDINATOR_SNAPSHOT, 100000)),
      boundedFile(env.CI_COORDINATOR_PUBLIC_KEY, 8192),
      now,
      repositories.configured(env)?.repositoryId
    );
    if (now - snapshot.observedAt > MAX_AGE) return unavailable("stale");
    if (snapshot.schema === 2) {
      if (!expected?.available) return unavailable("observer_context_unavailable");
      const context = snapshot.context;
      if (!context || Object.keys(expected).some(key => context[key] !== expected[key])) {
        const reason = snapshot.scheduler.reasonCode;
        return unavailable("observer_sync_pending", reason ? { observerReason: reason } : {});
      }
    } else if (expected?.available) return unavailable("observer_sync_pending");
    else if (expected) return unavailable("observer_context_unavailable");
    const schedulerHealth =
      snapshot.scheduler === null
        ? "unknown"
        : now - snapshot.scheduler.finishedAt > MAX_AGE
          ? "stale"
          : snapshot.scheduler.status;
    const waiting =
      snapshot.schema === 2 &&
      schedulerHealth === "ok" &&
      snapshot.schedulerUnit.active === "inactive" &&
      snapshot.schedulerUnit.sub === "dead" &&
      snapshot.schedulerUnit.result === "success" &&
      snapshot.schedulerUnit.exit === 0 &&
      snapshot.timer.active === "active" &&
      snapshot.timer.sub === "waiting" &&
      snapshot.timer.fileState === "enabled";
    return {
      available: true,
      ...snapshot,
      ...(snapshot.schema === 2
        ? {
            observerDesired: expected,
            observerSync: schedulerHealth === "stale" ? "stale" : "applied",
            schedulerWaiting: waiting
          }
        : {}),
      schedulerHealth,
      billingVerified: false,
      runtimeVerified: false,
      authority: "observation_only"
    };
  } catch {
    return unavailable("unavailable_or_invalid");
  }
}
async function historicalObserved(options = {}, load = () => require("./githubAppConfig").read()) {
  const initial = report(options);
  if (!["observer_context_unavailable", "unavailable_or_invalid"].includes(initial.reason) && !initial.available)
    return initial;
  try {
    const state = await load();
    return report({ ...options, desired: state.observerDesired });
  } catch {
    return report({ ...options, desired: { available: false, reason: "observer_desired_unavailable" } });
  }
}
// The hosted runner is the CI authority. The production updater already exposes
// a bounded, read-only GitHub Actions catalog, using the active source credential.
// A Lab heartbeat is neither required nor accepted as current evidence here.
async function observed({
  load = () => require("./githubAppConfig").read(),
  read = () => require("./ciEconomy").runs(),
  now = () => Math.floor(Date.now() / 1000)
} = {}) {
  const unavailable = (reason, observerDesired = null) => ({
    available: false,
    provider: "github_actions",
    reason,
    billingVerified: false,
    runtimeVerified: false,
    ...(observerDesired ? { observerDesired } : {})
  });
  let desired;
  try {
    const before = await load();
    desired = observerState(before.observerDesired);
    if (before.pending || !before.configured || !desired?.available)
      return unavailable("observer_context_unavailable", desired);
    const result = await read();
    const after = await load();
    const current = observerState(after.observerDesired);
    if (
      after.pending ||
      !after.configured ||
      !current?.available ||
      Object.keys(desired).some(key => current[key] !== desired[key]) ||
      result.repositoryId !== desired.repositoryId ||
      result.repository !== desired.repository
    )
      return unavailable("observer_sync_pending", current);
    const observedAt = Math.floor(Date.parse(result.checkedAt) / 1000);
    const time = now();
    if (!Number.isSafeInteger(observedAt) || observedAt > time || time - observedAt > MAX_AGE)
      return unavailable("stale", desired);
    if (!Array.isArray(result.runs) || result.runs.length > 30 || typeof result.truncated !== "boolean")
      return unavailable("unavailable_or_invalid", desired);
    const statuses = new Set(["queued", "in_progress", "requested", "waiting", "pending", "completed"]);
    const seen = new Set();
    const runs = result.runs.map(row => {
      const key = row.id + ":" + row.attempt;
      assert(
        row.repositoryId === desired.repositoryId &&
          id(row.id) &&
          id(row.attempt) &&
          !seen.has(key) &&
          /^[a-f0-9]{40}$/.test(row.sha) &&
          /^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(row.path) &&
          statuses.has(row.status) &&
          (row.conclusion === null || conclusions.has(row.conclusion))
      );
      assert(Number.isFinite(Date.parse(row.updatedAt)));
      seen.add(key);
      return Object.fromEntries(
        ["id", "attempt", "path", "sha", "status", "conclusion", "updatedAt"].map(k => [k, row[k]])
      );
    });
    return {
      available: true,
      schema: 3,
      provider: "github_actions",
      authority: "observation_only",
      observedAt,
      repositoryId: desired.repositoryId,
      context: { ...desired, verifiedAt: observedAt },
      observerDesired: desired,
      observerSync: "applied",
      runs,
      truncated: result.truncated,
      queue: [],
      recovery: null,
      billingVerified: false,
      runtimeVerified: false
    };
  } catch {
    return unavailable("unavailable_or_invalid", desired);
  }
}
module.exports = { normalize, signedPayload, report, historicalObserved, observed, observerState, MAX_AGE };
