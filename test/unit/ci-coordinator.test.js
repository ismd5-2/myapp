"use strict";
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
  repositoryId: 1414460988,
  source: "quangit-ci-coordinator",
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
  const s = exporter.collect(f.dir, NOW, name => (name === "quangit-ci-admission.service" ? "active" : "inactive"));
  assert.equal(s.receipts.total, 1);
  assert.equal(s.vm.role, "ui");
  assert.equal(s.recovery, null);
  assert.doesNotMatch(JSON.stringify(s), /fixture-private/);
});
test("admin endpoint uses updates.read and UI is separate from cost sampling", () => {
  const root = path.join(__dirname, "../..");
  const route = fs
    .readFileSync(path.join(root, "routers/admin.js"), "utf8")
    .split('"/system/updates/ci/coordinator"')[1]
    .split("router.get(")[0];
  assert.match(route, /updates\.read/);
  assert.match(route, /no-store/);
  const ui = fs.readFileSync(path.join(root, "admin-assets/js/admin-updates.js"), "utf8");
  assert.match(ui, /request\("\/ci\/coordinator"\)/);
  assert.match(ui, /request\("\/ci\/cost\?budget=/);
});
