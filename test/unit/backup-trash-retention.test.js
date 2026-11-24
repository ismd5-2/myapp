"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const retention = require("../../services/backupTrashRetention");
const local = require("../../services/backupTrash");
const offsite = require("../../services/backupOffsite");
const AppError = require("../../services/appError");
const DAY = 86400000;
const row = (id, age, other = {}) => ({
  id,
  deletedAt: new Date(Date.now() - age * DAY).toISOString(),
  purgeAllowed: age >= 30,
  ...other
});
function env(t, values) {
  const keys = [
    "BACKUP_TRASH_LOCAL_MODE",
    "BACKUP_TRASH_LOCAL_DAYS",
    "BACKUP_TRASH_R2_MODE",
    "BACKUP_TRASH_R2_DAYS",
    "BACKUP_TRASH_R2_SCOPE",
    "CLUSTER_EXPECTED_NODES"
  ];
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  t.after(() => {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  });
}
test("policy defaults off and invalid age or R2 scope fails closed", () => {
  assert.equal(retention.policy("local", {}).mode, "off");
  assert.equal(retention.policy("local", {}).days, 90);
  assert.equal(
    retention.policy("local", { BACKUP_TRASH_LOCAL_MODE: "auto", BACKUP_TRASH_LOCAL_DAYS: "29" }).valid,
    false
  );
  assert.equal(retention.policy("r2", { BACKUP_TRASH_R2_MODE: "auto" }).valid, false);
  assert.equal(retention.eligible(row("pending", 100, { purgePending: true }), 90), false);
});
test("off skips scanning and preview reports age candidates without mutation", async t => {
  env(t, {});
  let scans = 0;
  t.mock.method(local, "retentionPage", async () => {
    scans++;
    return { items: [row("old", 91), row("young", 89), row("pending", 100, { purgePending: true })] };
  });
  const purge = t.mock.method(local, "retentionPurge", async () => assert.fail("unexpected purge"));
  await retention.run();
  assert.equal(scans, 0);
  process.env.BACKUP_TRASH_LOCAL_MODE = "preview";
  const result = (await retention.run()).local;
  assert.equal(result.ageEligible, 1);
  assert.equal(result.pendingManual, 1);
  assert.equal(purge.mock.callCount(), 0);
  assert.equal(scans, 1);
});
test("automatic retention caps attempts and processes oldest first; unknown errors stop the batch", async t => {
  env(t, { BACKUP_TRASH_LOCAL_MODE: "auto", BACKUP_TRASH_LOCAL_DAYS: "30" });
  const rows = Array.from({ length: 9 }, (_, i) => row(String(i), 31 + i));
  t.mock.method(local, "retentionPage", async () => ({ items: rows }));
  const calls = [];
  let ambiguous = false;
  t.mock.method(local, "retentionPurge", async item => {
    if (ambiguous) throw Error("ambiguous");
    calls.push(item.id);
    if (item.id === "8") throw new AppError(409, "admin.backup_busy");
  });
  const result = (await retention.run()).local;
  assert.deepEqual(calls, ["8", "7", "6", "5", "4"]);
  assert.equal(result.deleted, 4);
  assert.equal(result.blocked, 1);
  ambiguous = true;
  const failure = (await retention.run()).local;
  assert.equal(failure.failed, 1);
  assert.equal(failure.items.length, 1);
});
test("truncated scans, cluster topology and mismatched R2 destination prevent any execution", async t => {
  env(t, { BACKUP_TRASH_LOCAL_MODE: "auto", BACKUP_TRASH_R2_MODE: "auto", BACKUP_TRASH_R2_SCOPE: "a".repeat(64) });
  t.mock.method(local, "retentionPage", async () => ({
    items: Array.from({ length: 100 }, (_, i) => row(String(i), 100)),
    nextCursor: "more"
  }));
  t.mock.method(local, "retentionPurge", async () => assert.fail("unexpected Local purge"));
  t.mock.method(offsite, "settings", () => ({ provider: "cloudflare-r2" }));
  t.mock.method(offsite, "retentionRows", async () => ({
    scope: "b".repeat(64),
    rows: [row("r2", 100, { scope: "b".repeat(64) })]
  }));
  t.mock.method(offsite, "retentionPurge", async () => assert.fail("unexpected R2 purge"));
  const result = await retention.run();
  assert.equal(result.local.reason, "scan_limit");
  assert.equal(result.r2.reason, "scope_mismatch");
  process.env.CLUSTER_EXPECTED_NODES = "2";
  assert.equal((await retention.run()).local.reason, "unsupported_topology");
});
test("Local automatic purge reuses real quarantine store, verifies replacement and requires strict audit", async t => {
  env(t, { BACKUP_TRASH_LOCAL_MODE: "auto", BACKUP_TRASH_LOCAL_DAYS: "30" });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-retention-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const backup = require("../../services/backup");
  const priorRoot = backup.BACKUP_ROOT;
  backup.BACKUP_ROOT = root;
  t.after(() => {
    backup.BACKUP_ROOT = priorRoot;
  });
  const id = "2043-01-01T00-00-00-000Z",
    newer = "2043-01-02T00-00-00-000Z";
  await fs.mkdir(path.join(root, id));
  await fs.mkdir(path.join(root, newer));
  await fs.writeFile(path.join(root, newer, "fixture"), "preserve");
  const store = local.createStore(root);
  const moved = await store.move(id);
  const aged = String(Date.now() - 31 * DAY) + moved.handle.slice(13);
  await fs.rename(path.join(root, ".backup-trash-" + moved.handle), path.join(root, ".backup-trash-" + aged));
  t.mock.method(require("../../services/config"), "load", async () => {});
  t.mock.method(require("../../services/config"), "get", () => null);
  t.mock.method(require("../../services/operationLock"), "run", async (kind, work) => work({ assert() {} }));
  t.mock.method(backup, "page", async () => ({ items: [{ id: newer }] }));
  t.mock.method(backup, "inspect", async () => ({ recoveryReady: true }));
  const control = require("../../services/backupControl");
  t.mock.method(control, "protectedBackup", async () => false);
  let verified = false,
    auditReady = false;
  t.mock.method(control, "verification", async () => ({ result: { success: verified } }));
  const audits = [];
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    if (options?.strict && !auditReady) throw new AppError(503, "errors.audit_unavailable");
    audits.push({ req, details, options });
  });
  const blocked = (await retention.run()).local;
  assert.equal(blocked.blocked, 1, JSON.stringify(blocked));
  verified = true;
  assert.equal((await retention.run()).local.failed, 1);
  assert.equal((await store.list()).items.length, 1);
  auditReady = true;
  assert.equal((await retention.run()).local.deleted, 1);
  assert.deepEqual((await store.list()).items, []);
  assert.equal(audits[0].req, null);
  assert.equal(audits[0].options.strict, true);
  assert.equal(audits[0].details.metadata.automatic, true);
  assert.equal(await fs.readFile(path.join(root, newer, "fixture"), "utf8"), "preserve");
});
