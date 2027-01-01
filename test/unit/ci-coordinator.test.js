"use strict";
require("../helpers/repository-env");
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const ci = require("../../services/ciCoordinator");
const exporter = require("../../scripts/ci-coordinator-export.cjs");
const adapter = require("../../services/tasks/adapters/ciCoordinator");
const NOW = 1800000000;
const row = {
  repositoryId: 78102345,
  key: "123:2",
  role: "ui",
  pr: 7,
  run: 123,
  attempt: 2,
  phase: "running",
  createdAt: NOW - 60,
  lastObservedAt: NOW - 10,
  conclusion: null
};
const recovery = {
  repositoryId: 78102345,
  role: "admission",
  pr: 8,
  run: 124,
  attempt: 2,
  issuedAt: NOW - 60,
  expiresAt: NOW + 60,
  category: "queued_infrastructure"
};
const snapshot = {
  schema: 1,
  repositoryId: 78102345,
  source: "ismd5-ci-coordinator",
  observedAt: NOW,
  queue: [row],
  recovery: [recovery],
  receiver: "inactive",
  vm: { state: "active", role: "ui" },
  scheduler: { status: "ok", finishedAt: NOW - 30, remaining: 2, quarantined: 0 },
  receipts: { total: 1, pending: 1, running: 0, observed: 0, retired: 0 }
};
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ci-observer-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const key = privateKey.export({ type: "pkcs8", format: "pem" });
  const pub = publicKey.export({ type: "spki", format: "pem" });
  const file = path.join(dir, "snapshot.json"),
    pubFile = path.join(dir, "public.pem");
  fs.writeFileSync(pubFile, pub, { mode: 0o600 });
  const env = { CI_COORDINATOR_OBSERVE: "true", CI_COORDINATOR_SNAPSHOT: file, CI_COORDINATOR_PUBLIC_KEY: pubFile };
  const save = data => fs.writeFileSync(file, JSON.stringify(exporter.sign(data, key)), { mode: 0o600 });
  return { dir, key, pub, file, env, save };
}
test("signed snapshot verified, allowlisted fields only", t => {
  const f = setup(t);
  f.save({ ...snapshot, token: "fixture-secret", queue: [{ ...row, lease: { secret: "fixture-secret" } }] });
  const r = ci.report({ env: f.env, now: NOW });
  assert.equal(r.available, true);
  assert.equal(r.schedulerHealth, "ok");
  assert.equal(r.authority, "observation_only");
  assert.equal(r.runtimeVerified, false);
  assert.equal(r.billingVerified, false);
  assert.doesNotMatch(JSON.stringify(r), /fixture-secret|lease/);
});
test("previous coordinator snapshots retain signature and repository checks", t => {
  const f = setup(t);
  const old = { ...snapshot, source: "quangit-ci-coordinator" };
  f.save(old);
  assert.equal(ci.report({ env: f.env, now: NOW }).available, true);
  for (const change of [{ source: "unrecognized" }, { repositoryId: 1 }]) {
    f.save({ ...old, ...change });
    assert.equal(ci.report({ env: f.env, now: NOW }).available, false);
  }
});
test("disabled, missing, invalid, future and stale evidence never claims availability", t => {
  const f = setup(t);
  assert.equal(ci.report({ env: {}, now: NOW }).reason, "disabled");
  assert.equal(ci.report({ env: f.env, now: NOW }).available, false);
  f.save(snapshot);
  assert.equal(ci.report({ env: f.env, now: NOW + 301 }).reason, "stale");
  assert.equal(ci.report({ env: f.env, now: NOW - 1 }).available, false);
  const envelope = JSON.parse(fs.readFileSync(f.file));
  envelope.payload = Buffer.from(JSON.stringify({ ...snapshot, receiver: "active" })).toString("base64");
  fs.writeFileSync(f.file, JSON.stringify(envelope));
  assert.equal(ci.report({ env: f.env, now: NOW }).available, false);
  f.save({ ...snapshot, repositoryId: 1 });
  assert.equal(ci.report({ env: f.env, now: NOW }).available, false);
});
test("heartbeat staleness independent of export time and absent sources unknown", t => {
  const f = setup(t);
  f.save({
    ...snapshot,
    scheduler: { ...snapshot.scheduler, finishedAt: NOW - 301 },
    receipts: null,
    recovery: null,
    vm: null
  });
  const r = ci.report({ env: f.env, now: NOW });
  assert.equal(r.available, true);
  assert.equal(r.schedulerHealth, "stale");
  assert.equal(r.receipts, null);
  assert.equal(r.recovery, null);
});
test("queue projection and recovery recommendations never authorize actions", () => {
  const a = adapter.map(row, NOW),
    b = adapter.map(recovery, NOW, true);
  assert.equal(adapter.map(row, NOW, false, 481).sourceId.startsWith("481:"), true);
  assert.throws(() => adapter.map({ ...row, repositoryId: undefined }, NOW), /repository_unverified/);
  assert.equal(a.status, "running");
  assert.equal(b.status, "blocked");
  assert.equal(adapter.map(recovery, NOW + 60, true).status, "skipped");
  assert.equal(adapter.map({ ...row, phase: "finished", conclusion: null }, NOW).status, "unknown");
  assert.equal(adapter.map({ ...row, phase: "finished", conclusion: "failure" }, NOW).status, "failed");
  assert.equal(adapter.map({ ...row, phase: "expired" }, NOW).status, "skipped");
  assert.equal(adapter.map(row, NOW + 301).status, "unknown");
  assert.notEqual(a.sourceId, b.sourceId);
  assert.equal(a.capabilities.cancel, false);
  assert.equal(b.capabilities.retry, false);
  assert.equal(require("../../services/tasks/kinds").get(a.kind).category, "update");
});
test("adapter unavailable and active/recent projection", async () => {
  assert.equal((await adapter.scan({}, () => ({ available: false, reason: "stale" }))).available, false);
  const data = { available: true, ...snapshot, queue: [{ ...row, phase: "finished", conclusion: "success" }] };
  assert.equal((await adapter.scan({ mode: "active" }, () => data)).items[0].kind, "ci.coordinator.recovery");
  assert.equal((await adapter.scan({ mode: "recent" }, () => data)).items[0].kind, "ci.coordinator.reservation");
});
test("snapshot rejects duplicate identities and bad schema", () => {
  assert.throws(() => ci.normalize({ ...snapshot, queue: [row, row] }, NOW));
  assert.throws(() => ci.normalize({ ...snapshot, queue: [{ ...row, phase: "fake" }] }, NOW));
  assert.throws(() => ci.normalize({ ...snapshot, receiver: "healthy" }, NOW));
});
test("exporter reads private fixture journal and SQLite without exporting raw payloads", t => {
  if (process.getuid() !== 0) {
    // source permissions are root-only; run this case in privileged isolated fixture too.
    t.skip("root-owned fixture source contract; separately tested in root-only fixture");
    return;
  }
  const f = setup(t);
  for (const dir of ["queue", "lifecycle", "receipts", "recovery"])
    fs.mkdirSync(path.join(f.dir, dir), { mode: 0o700 });
  const write = (p, x) => fs.writeFileSync(path.join(f.dir, p), JSON.stringify(x), { mode: 0o600 });
  write("queue/queue.json", {
    schema: 1,
    entries: [
      {
        key: row.key,
        role: row.role,
        phase: row.phase,
        created: row.createdAt,
        observed_at: row.lastObservedAt,
        snapshot: { pr: row.pr, run: row.run, attempt: 1, sha: "fixture-private" },
        lease: { secret: "fixture-private" }
      }
    ]
  });
  write("lifecycle/state.json", { name: "qit-ui-fixture", credential: "fixture-private" });
  write("receipts/scheduler-heartbeat.json", {
    schema: 1,
    source: "ci-admission-scheduler",
    status: "ok",
    finished_at: NOW - 30,
    delivery: { remaining: 2, quarantined: 0 }
  });
  const db = new DatabaseSync(path.join(f.dir, "receipts/receipts.sqlite"));
  db.exec(
    "CREATE TABLE receipt(key TEXT); INSERT INTO receipt VALUES('fixture-private'); CREATE TABLE work(state TEXT); INSERT INTO work VALUES('pending');"
  );
  db.close();
  fs.chmodSync(path.join(f.dir, "receipts/receipts.sqlite"), 0o600);
  const s = exporter.collect(f.dir, NOW, name => (name === "ismd5-ci-admission.service" ? "active" : "inactive"));
  assert.equal(s.repositoryId, snapshot.repositoryId);
  assert.equal(s.receipts.total, 1);
  assert.equal(s.vm.role, "ui");
  assert.equal(s.recovery, null);
  assert.doesNotMatch(JSON.stringify(s), /fixture-private/);
});
test("admin endpoint uses updates.read and UI is separate from cost sampling", () => {
  const root = path.join(__dirname, "../..");
  const route = fs
    .readFileSync(path.join(root, "routers/adminUpdates.js"), "utf8")
    .split('"/system/updates/ci/coordinator"')[1]
    .split("router.get(")[0];
  assert.match(route, /updates\.read/);
  assert.match(route, /no-store/);
  const ui = fs.readFileSync(path.join(root, "admin-assets/js/admin-updates-ci.js"), "utf8");
  assert.match(ui, /request\("\/ci\/coordinator"\)/);
  assert.match(ui, /request\("\/ci\/cost\?budget=/);
});

const desired = {
  available: true,
  repository: "ismd5-fixture/private-source",
  repositoryId: 59120,
  ownerId: 11093,
  ownerType: "Organization",
  visibility: "private",
  appId: "123",
  installationId: "456",
  appRevision: 7,
  sourceRevision: 19,
  configDigest: "e".repeat(64)
};
const applied = {
  schema: 2,
  source: snapshot.source,
  repositoryId: desired.repositoryId,
  context: { ...desired, verifiedAt: NOW - 40 },
  observedAt: NOW,
  receiver: "active",
  scheduler: {
    status: "ok",
    attemptedAt: NOW - 40,
    finishedAt: NOW - 30,
    lastSuccessAt: NOW - 30,
    stage: "complete",
    reasonCode: null,
    retryAt: null,
    runtimeSha: "f".repeat(40),
    remaining: 0,
    quarantined: 0,
    historical: 0
  },
  schedulerUnit: { active: "inactive", sub: "dead", result: "success", exit: 0 },
  timer: { active: "active", sub: "waiting", fileState: "enabled" },
  receipts: snapshot.receipts
};

test("signed observer state is matched to the desired repository, App and revision", async t => {
  const f = setup(t);
  const now = NOW;
  const options = { env: f.env, now, desired };
  f.save({ ...applied, queue: [row], recovery: [recovery] });
  const state = ci.report(options);
  assert.equal(state.observerSync, "applied");
  assert.equal(state.schedulerWaiting, true);
  assert.equal(state.scheduler.runtimeSha, applied.scheduler.runtimeSha);
  assert.equal(state.authority, "observation_only");
  assert.deepEqual(state.queue, []);
  assert.equal(state.recovery, null);
  const actual = await ci.historicalObserved({ env: f.env, now }, async () => ({ observerDesired: desired }));
  assert.equal(actual.observerSync, "applied");
  for (const nowDesired of [
    { ...desired, repositoryId: 42 },
    { ...desired, sourceRevision: 20 },
    { ...desired, configDigest: "a".repeat(64) }
  ]) {
    const pending = ci.report({ ...options, desired: nowDesired });
    assert.equal(pending.reason, "observer_sync_pending");
    assert.equal(pending.context, undefined);
    assert.equal(pending.receipts, undefined);
  }
  assert.equal(ci.report({ ...options, desired: null }).reason, "observer_context_unavailable");
  f.save(snapshot);
  assert.equal(ci.report(options).reason, "observer_sync_pending");
  f.save({ ...applied, timer: { ...applied.timer, active: "inactive" } });
  assert.equal(ci.report(options).schedulerWaiting, false);
  f.save({
    ...applied,
    scheduler: { ...applied.scheduler, attemptedAt: NOW - 350, lastSuccessAt: NOW - 325, finishedAt: NOW - 325 }
  });
  assert.equal(ci.report(options).observerSync, "stale");
  assert.equal(ci.report(options).schedulerWaiting, false);
});

test("observer preserves safe setup diagnostics when the broker never opened a context", t => {
  const f = setup(t);
  f.save({
    ...applied,
    context: null,
    repositoryId: null,
    receipts: null,
    scheduler: {
      ...applied.scheduler,
      status: "degraded",
      stage: "installation",
      reasonCode: "github_permission_missing_actions"
    }
  });
  const report = ci.report({ env: f.env, now: NOW, desired });
  assert.equal(report.reason, "observer_sync_pending");
  assert.equal(report.observerReason, "github_permission_missing_actions");
  assert.equal(report.receipts, undefined);
});

test("Observer exporter reads only the status snapshot for the same application pass", t => {
  if (process.getuid() !== 0) return t.skip("requires a root-owned isolated fixture");
  const f = setup(t);
  fs.mkdirSync(path.join(f.dir, "receipts"), { mode: 0o700 });
  const write = (name, value) =>
    fs.writeFileSync(path.join(f.dir, "receipts", name), JSON.stringify(value), { mode: 0o600 });
  write("scheduler-heartbeat.json", {
    schema: 1,
    source: "ci-admission-scheduler",
    provider: "github_app",
    pass_id: "pass-1",
    context: applied.context,
    status: "ok",
    attempted_at: NOW - 40,
    finished_at: NOW - 30,
    last_success_at: NOW - 30,
    stage: "complete",
    reason_code: null,
    retry_at: null,
    runtime_sha: applied.scheduler.runtimeSha,
    delivery: { remaining: 0, quarantined: 0, historical: 0 }
  });
  write("receipts.sqlite", { oldDatabase: "unverified-legacy-data" });
  write("scheduler-status.json", { pass_id: "pass-0", queue: { receipts: 1, work: [{ state: "pending" }] } });
  const properties = name =>
    name.endsWith(".timer")
      ? { ActiveState: "active", SubState: "waiting", UnitFileState: "enabled" }
      : { ActiveState: "inactive", SubState: "dead", Result: "success", ExecMainStatus: "0" };
  const collect = () => exporter.collect(f.dir, NOW, () => "active", properties);
  assert.equal(collect().receipts, null);
  write("scheduler-status.json", { pass_id: "pass-1", queue: { receipts: 1, work: [{ state: "pending" }] } });
  assert.deepEqual(collect().receipts, snapshot.receipts);
  assert.doesNotMatch(JSON.stringify(collect()), /unverified-legacy-data/);
});

test("hosted observer reads bounded GitHub metadata without Lab files, rejects stale or mismatched evidence", async () => {
  const app = { configured: true, observerDesired: desired };
  const row = {
    repositoryId: desired.repositoryId,
    id: 123,
    attempt: 1,
    sha: "a".repeat(40),
    path: ".github/workflows/ci.yml",
    status: "in_progress",
    conclusion: null,
    updatedAt: new Date(NOW * 1000).toISOString(),
    secret: "must-not-leak"
  };
  const result = {
    repositoryId: desired.repositoryId,
    repository: desired.repository,
    runs: [row],
    checkedAt: row.updatedAt,
    truncated: true
  };
  const observe = (read = result, load = async () => app) =>
    ci.observed({ load, read: async () => read, now: () => NOW });
  const good = await observe();
  assert.equal(good.available, true);
  assert.equal(good.provider, "github_actions");
  assert.equal(good.authority, "observation_only");
  assert.equal(good.truncated, true);
  assert.equal(good.runtimeVerified, false);
  assert.equal(good.runs[0].id, 123);
  assert.equal(good.runs[0].secret, undefined);
  assert.deepEqual(good.queue, []);
  assert.equal((await observe({ ...result, repositoryId: 42 })).reason, "observer_sync_pending");
  assert.equal((await observe({ ...result, checkedAt: new Date((NOW - 301) * 1000).toISOString() })).reason, "stale");
  assert.equal((await observe({ ...result, runs: [row, row] })).available, false);
  assert.equal((await observe({ ...result, runs: [{ ...row, repositoryId: 42 }] })).available, false);
  let reads = 0;
  assert.equal(
    (
      await observe(result, async () =>
        ++reads === 1
          ? app
          : {
              ...app,
              observerDesired: { ...desired, sourceRevision: desired.sourceRevision + 1 }
            }
      )
    ).reason,
    "observer_sync_pending"
  );
});
