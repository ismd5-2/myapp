"use strict";
// Independently attested lab telemetry. Read-only, fail-closed and never a cutover authorization.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const { createPublicKey, verify } = require("node:crypto");
const { catalogPlan } = require("../scripts/ci-lab-policy.cjs");
const repositories = require("./githubRepository");
const MAX = 256 * 1024;
const FRESH_MS = 15 * 60 * 1000;
const OPS = Object.freeze({
  backup: "lab.dr.backup",
  restore: "lab.dr.restore",
  migration: "lab.dr.migration",
  preflight: "lab.dr.preflight",
  runner: "lab.dr.runner",
  drill: "lab.dr.drill"
});
const TITLES = Object.freeze({
  backup: "CI Lab: backup",
  restore: "CI Lab: restore",
  migration: "CI Lab: migration",
  preflight: "CI Lab: preflight",
  runner: "CI Lab: runner recovery",
  drill: "CI Lab: disaster drill"
});
const STAGES = ["queued", "preflight", "archive", "upload", "download", "verify", "rebuild", "cleanup", "complete"];
const STATES = ["queued", "running", "blocked", "failed", "cancelled", "partial_success", "success"];
const TERMINAL = new Set(["failed", "cancelled", "partial_success", "success"]);
const CODES = ["none", "capacity", "unavailable", "integrity", "credential", "interrupted", "unverified", "unknown"];
const RESULTS = {
  backup: "offsite-restore-verified",
  restore: "staging-verified",
  migration: "migration-verified",
  preflight: "preflight-verified",
  runner: "role-job-verified",
  drill: "independent-drill-verified"
};
function check(ok, code) {
  if (!ok) throw Error(code);
}
function exact(obj, keys) {
  return (
    obj &&
    typeof obj === "object" &&
    !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length &&
    keys.every(k => Object.hasOwn(obj, k))
  );
}
function time(s) {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)) return NaN;
  const n = Date.parse(s);
  return Number.isFinite(n) && new Date(n).toISOString() === s ? n : NaN;
}
function validId(s) {
  return typeof s === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(s);
}
function base64(s, limit) {
  check(
    typeof s === "string" &&
      s.length <= Math.ceil(limit / 3) * 4 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(s),
    "ldr_encoding_invalid"
  );
  const b = Buffer.from(s, "base64");
  check(b.length > 0 && b.length <= limit && b.toString("base64") === s, "ldr_encoding_invalid");
  return b;
}
function openEnvelope(raw, publicKeyDer) {
  check(Buffer.isBuffer(raw) && raw.length <= MAX, "ldr_report_size_invalid");
  const env = JSON.parse(raw.toString("utf8"));
  check(exact(env, ["schema", "payload", "signature"]) && env.schema === 1, "ldr_envelope_invalid");
  const payload = base64(env.payload, 128 * 1024);
  const sig = base64(env.signature, 64);
  const key = createPublicKey({ key: base64(publicKeyDer, 128), format: "der", type: "spki" });
  check(
    key.asymmetricKeyType === "ed25519" && sig.length === 64 && verify(null, payload, key, sig),
    "ldr_signature_invalid"
  );
  return JSON.parse(payload.toString("utf8"));
}
function validTask(t, reportTime) {
  if (
    !exact(t, ["id", "operation", "attempt", "status", "stage", "updatedAt", "progress", "code", "result"]) ||
    !validId(t.id) ||
    !Object.hasOwn(OPS, t.operation) ||
    !Number.isSafeInteger(t.attempt) ||
    t.attempt < 1 ||
    t.attempt > 100 ||
    !STATES.includes(t.status) ||
    !STAGES.includes(t.stage) ||
    !CODES.includes(t.code) ||
    !Number.isFinite(time(t.updatedAt)) ||
    time(t.updatedAt) > reportTime ||
    !(t.progress === null || (Number.isInteger(t.progress) && t.progress >= 0 && t.progress <= 100))
  )
    return false;
  if (t.status === "success")
    return t.stage === "complete" && t.progress === 100 && t.code === "none" && t.result === RESULTS[t.operation];
  return (
    t.progress !== 100 &&
    t.result === "unverified" &&
    ((t.status !== "failed" && t.status !== "blocked") || t.code !== "none")
  );
}
function verifyReport(raw, key, now = Date.now(), repositoryId = repositories.configured()?.repositoryId) {
  const r = openEnvelope(raw, key);
  check(
    exact(r, ["schema", "repositoryId", "generatedAt", "labStatus", "points", "tasks"]) &&
      r.schema === 1 &&
      Number.isSafeInteger(repositoryId) &&
      repositoryId > 0 &&
      r.repositoryId === repositoryId &&
      ["online", "offline", "unknown"].includes(r.labStatus),
    "ldr_report_invalid"
  );
  const at = time(r.generatedAt);
  check(Number.isFinite(at) && at <= now && now - at <= FRESH_MS, "ldr_report_stale");
  check(
    Array.isArray(r.points) &&
      r.points.length <= 100 &&
      Array.isArray(r.tasks) &&
      r.tasks.length <= 100 &&
      r.tasks.every(t => validTask(t, at)) &&
      new Set(r.tasks.map(t => t.id + ":" + t.attempt)).size === r.tasks.length,
    "ldr_report_records_invalid"
  );
  const plan = catalogPlan(r.points, now, repositoryId);
  // A signed but incomplete or malformed catalog is degraded, not a recovery point.
  return {
    generatedAt: r.generatedAt,
    labStatus: r.labStatus,
    tasks: r.tasks.map(task => ({ ...task, repositoryId })),
    plan
  };
}
function healthFrom(r) {
  const plan = r.plan;
  const status = r.labStatus !== "online" || plan.status !== "recorded-point-within-target" ? "warning" : "up";
  return {
    status,
    enabled: true,
    reason:
      r.labStatus === "offline"
        ? "ldr_lab_offline"
        : r.labStatus === "unknown"
          ? "ldr_lab_unknown"
          : plan.status !== "recorded-point-within-target"
            ? "ldr_backup_unverified_or_stale"
            : "ldr_observer_attested",
    labStatus: r.labStatus,
    checkedAt: r.generatedAt,
    backupAgeHours: plan.ageHours,
    verifiedRecordCount: plan.verifiedRecordCount,
    unverifiedCount: plan.unverifiedCount,
    readinessAuthorized: false
  };
}
function map(t) {
  const repositoryId = t.repositoryId ?? repositories.configured()?.repositoryId;
  check(Number.isSafeInteger(repositoryId) && repositoryId > 0, "ldr_report_invalid");
  const id = String(repositoryId) + ":" + t.id + ":" + t.attempt;
  return {
    kind: OPS[t.operation],
    title: TITLES[t.operation],
    source: "external",
    sourceNamespace: "lab-disaster-recovery",
    sourceId: id,
    sourceEventId: id + ":" + t.updatedAt,
    nativeStatus: t.status,
    status: t.status,
    isTerminal: TERMINAL.has(t.status),
    sourceVersion: time(t.updatedAt),
    occurredAt: t.updatedAt,
    finishedAt: TERMINAL.has(t.status) ? t.updatedAt : null,
    stage: t.stage,
    progress:
      t.progress === null ? { mode: "indeterminate" } : { mode: "determinate", completed: t.progress, total: 100 },
    message: "Independent observer attestation; not CI cutover evidence",
    errorCode: t.code === "none" ? "" : "ldr_" + t.code,
    attempt: t.attempt,
    maxAttempts: t.attempt,
    durable: true,
    retryable: false,
    engine: "lab-dr-observer",
    resource: { type: "lab-dr-operation", id, scope: String(repositoryId) },
    metadata: { repositoryId, result: t.result, attested: true, readinessAuthorized: false },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
function enabled(env = process.env) {
  return env.LDR_OBSERVER_ENABLED === "true";
}
async function readReport(env = process.env, now = Date.now()) {
  check(enabled(env), "ldr_observer_disabled");
  check(
    typeof env.LDR_OBSERVER_REPORT_FILE === "string" &&
      env.LDR_OBSERVER_REPORT_FILE.startsWith("/") &&
      typeof env.LDR_OBSERVER_PUBLIC_KEY === "string",
    "ldr_observer_unconfigured"
  );
  // The operator mounts a read-only, independently maintained report and pins the public key.
  // No URLs, shell commands or credentials are accepted from an admin request.
  const fd = await fs.open(
    env.LDR_OBSERVER_REPORT_FILE,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await fd.stat();
    check(
      stat.isFile() && stat.nlink === 1 && stat.size > 0 && stat.size <= MAX && !(stat.mode & 0o022),
      "ldr_report_file_invalid"
    );
    const buf = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < buf.length) {
      const { bytesRead } = await fd.read(buf, used, buf.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    const end = await fd.stat();
    check(used === stat.size && end.size === stat.size && end.mtimeMs === stat.mtimeMs, "ldr_report_changed");
    const source = await repositories.current(env);
    check(source, "ldr_observer_unconfigured");
    return verifyReport(buf.subarray(0, used), env.LDR_OBSERVER_PUBLIC_KEY, now, source.repositoryId);
  } finally {
    await fd.close();
  }
}
async function health(env = process.env, now = Date.now()) {
  if (!enabled(env))
    return { status: "unchecked", enabled: false, reason: "ldr_observer_disabled", readinessAuthorized: false };
  try {
    return healthFrom(await readReport(env, now));
  } catch {
    return {
      status: "unknown",
      enabled: true,
      reason: "ldr_observer_unavailable_or_stale",
      readinessAuthorized: false
    };
  }
}
module.exports = { OPS, enabled, openEnvelope, verifyReport, healthFrom, map, readReport, health };
