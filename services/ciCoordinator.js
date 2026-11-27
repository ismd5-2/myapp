"use strict";
// Read-only signed telemetry. Never an input to CI routing, merge or release gates.
const fs = require("node:fs");
const crypto = require("node:crypto");
const REPO_ID = 1414460988;
const SNAPSHOT_SOURCE = "quangit-ci-coordinator";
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
function normalize(x, now = Math.floor(Date.now() / 1000)) {
  assert(x?.schema === 1 && x.repositoryId === REPO_ID && x.source === SNAPSHOT_SOURCE && timestamp(x.observedAt, now));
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
  assert(
    x.receipts === null ||
      (count(x.receipts.total, 4096) &&
        count(x.receipts.pending, 128) &&
        count(x.receipts.running, 128) &&
        count(x.receipts.observed, 128) &&
        count(x.receipts.retired, 128))
  );
  return {
    schema: 1,
    repositoryId: REPO_ID,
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
    receipts:
      x.receipts === null
        ? null
        : {
            total: x.receipts.total,
            pending: x.receipts.pending,
            running: x.receipts.running,
            observed: x.receipts.observed,
            retired: x.receipts.retired
          }
  };
}
function signedPayload(envelope, key, now) {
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
  return normalize(JSON.parse(payload.toString("utf8")), now);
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
function report({ env = process.env, now = Math.floor(Date.now() / 1000) } = {}) {
  const unavailable = reason => ({ available: false, reason, billingVerified: false, runtimeVerified: false });
  if (env.CI_COORDINATOR_OBSERVE !== "true") return unavailable("disabled");
  try {
    const snapshot = signedPayload(
      JSON.parse(boundedFile(env.CI_COORDINATOR_SNAPSHOT, 100000)),
      boundedFile(env.CI_COORDINATOR_PUBLIC_KEY, 8192),
      now
    );
    if (now - snapshot.observedAt > MAX_AGE) return unavailable("stale");
    const schedulerHealth =
      snapshot.scheduler === null
        ? "unknown"
        : now - snapshot.scheduler.finishedAt > MAX_AGE
          ? "stale"
          : snapshot.scheduler.status;
    return {
      available: true,
      ...snapshot,
      schedulerHealth,
      billingVerified: false,
      runtimeVerified: false,
      authority: "observation_only"
    };
  } catch {
    return unavailable("unavailable_or_invalid");
  }
}
module.exports = { normalize, signedPayload, report, REPO_ID, MAX_AGE };
