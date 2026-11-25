"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const storage = require("../../services/storage");
const media = require("../../services/studioAssetTrash");
const retention = require("../../services/studioAssetRetention");
const AppError = require("../../services/appError");
const DAY = 86400000;
const local = { driver: "local", localGeneration: "", version: "fixture" };
const row = (id, days, extra = {}) => ({
  id,
  name: "fixture",
  generation: "",
  deletedAt: new Date(Date.now() - days * DAY).toISOString(),
  purgeAllowed: true,
  bytes: 10,
  ...extra
});
function env(t, values = {}) {
  const keys = ["MEDIA_TRASH_MODE", "MEDIA_TRASH_DAYS", "MEDIA_TRASH_SCOPE", "CLUSTER_EXPECTED_NODES"];
  const prior = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, values);
  t.after(() => {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  });
}
test("Media retention defaults off and requires valid age and destination pin for auto", () => {
  assert.deepEqual(retention.policy({}), { mode: "off", days: 90, scope: "", valid: true });
  assert.equal(retention.policy({ MEDIA_TRASH_MODE: "auto" }).valid, false);
  assert.equal(retention.policy({ MEDIA_TRASH_DAYS: "29" }).valid, false);
  assert.equal(retention.policy({ MEDIA_TRASH_DAYS: "3651" }).valid, false);
  assert.notEqual(
    retention.scope(local),
    retention.scope({ ...local, localGeneration: "22222222-2222-4222-8222-222222222222" })
  );
  assert.equal(retention.eligible(row("pending", 100, { state: "restoring" }), local, 90), false);
  assert.equal(retention.eligible(row("old generation", 100, { generation: "other" }), local, 90), false);
});
test("Media off skips inventory; preview only counts, and permission gates require both grants", async t => {
  env(t);
  let scans = 0;
  t.mock.method(media, "retentionInventory", async () => {
    scans++;
    return { settings: local, rows: [row("old", 100), row("young", 40), row("pending", 100, { purgePending: true })] };
  });
  t.mock.method(media, "retentionPurge", async () => assert.fail("preview mutated"));
  assert.equal((await retention.run()).mode, "off");
  assert.equal(scans, 0);
  process.env.MEDIA_TRASH_MODE = "preview";
  const result = await retention.run();
  assert.equal(result.ageEligible, 1);
  assert.equal(result.pendingManual, 1);
  assert.equal(result.deleted, 0);
  let grant = "layout.read";
  t.mock.method(require("../../services/adminPermissions"), "can", (user, key) => grant === "both" || key === grant);
  await assert.rejects(() => retention.preview({ user: {} }), { statusCode: 403 });
  grant = "trash.read";
  await assert.rejects(() => retention.preview({ user: {} }), { statusCode: 403 });
  grant = "both";
  assert.equal((await retention.preview({ user: {} })).ageEligible, 1);
});
test("Media auto refuses changed scope, multi-node or truncated scan, caps attempts, skips references and stops ambiguous failures", async t => {
  env(t, { MEDIA_TRASH_MODE: "auto", MEDIA_TRASH_DAYS: "30", MEDIA_TRASH_SCOPE: "a".repeat(64) });
  let rows = Array.from({ length: 8 }, (_, i) => row(String(i), 31 + i));
  t.mock.method(media, "retentionInventory", async () => ({ rows, settings: local }));
  const calls = [];
  let ambiguous = false;
  t.mock.method(media, "retentionPurge", async item => {
    calls.push(item.id);
    if (ambiguous) throw Error("lost response");
    if (item.id === "7") throw new AppError(409, "storage.reference_changed");
    return { bytes: item.bytes };
  });
  assert.equal((await retention.run()).reason, "scope_mismatch");
  process.env.MEDIA_TRASH_SCOPE = retention.scope(local);
  process.env.CLUSTER_EXPECTED_NODES = "2";
  assert.equal((await retention.run()).reason, "unsupported_topology");
  process.env.CLUSTER_EXPECTED_NODES = "1";
  const original = rows;
  rows = Array.from({ length: 1001 }, (_, i) => row(String(i), 50));
  assert.equal((await retention.run()).reason, "scan_limit");
  assert.deepEqual(calls, []);
  rows = original;
  const result = await retention.run();
  assert.deepEqual(calls, ["7", "6", "5", "4", "3"]);
  assert.equal(result.blocked, 1);
  assert.equal(result.deleted, 4);
  assert.equal(result.bytes, 40);
  ambiguous = true;
  const failure = await retention.run();
  assert.equal(failure.failed, 1);
  assert.equal(failure.items.length, 1);
});
test("Media Local auto uses actual quarantine, rechecks references, snapshot, lease, scope and strict audit", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-media-retention-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const prior = storage.ROOT;
  storage.ROOT = root;
  t.after(() => {
    storage.ROOT = prior;
  });
  env(t, { MEDIA_TRASH_MODE: "auto", MEDIA_TRASH_DAYS: "30", MEDIA_TRASH_SCOPE: retention.scope(local) });
  const name = "11111111-1111-4111-8111-111111111111-fixture.png";
  const target = path.join(root, "site", "studio", name);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, "fixture only");
  const store = media.createStore(root);
  const moved = await store.archive(name);
  const record = path.join(root, ".studio-trash", moved.id, "record.json");
  const payload = path.join(root, ".studio-trash", moved.id, "payload");
  await fs.writeFile(record, JSON.stringify({ ...moved, deletedAt: new Date(Date.now() - 31 * DAY).toISOString() }));
  t.mock.method(storage, "filePath", () => target);
  t.mock.method(storage, "assertTopology", () => {});
  t.mock.method(require("../../services/storageS3"), "settings", () => local);
  t.mock.method(require("../../services/config"), "load", async () => {});
  t.mock.method(require("../../services/storageLifecycle"), "assertNoTransition", async () => {});
  t.mock.method(require("../../services/operationLock"), "run", async (kind, work, options) => {
    assert.equal(options.key, "storage");
    return work({ assert() {} });
  });
  let referenced = true;
  t.mock.method(
    require("../../services/repairTools"),
    "referencedMedia",
    async () => new Set(referenced ? [storage.url("site/studio", name)] : [])
  );
  for (const model of ["DocumentTemplate", "ErrorPage", "CommerceProduct"]) {
    t.mock.method(require("../../models/" + model), "find", () => ({
      select: () => ({ lean: () => ({ cursor: async function* () {} }) })
    }));
  }
  let auditReady = false,
    switchScope = false;
  const audits = [];
  const pinned = process.env.MEDIA_TRASH_SCOPE;
  t.mock.method(require("../../services/audit"), "record", async (req, details, options) => {
    if (options?.strict && !auditReady) throw new AppError(503, "errors.audit_unavailable");
    audits.push({ req, details, options });
    if (switchScope) process.env.MEDIA_TRASH_SCOPE = "b".repeat(64);
  });
  assert.equal((await retention.run()).blocked, 1);
  referenced = false;
  const snapshot = (await media.retentionInventory()).rows[0];
  await assert.rejects(() => media.retentionPurge({ ...snapshot, hash: "f".repeat(64) }, () => {}), {
    statusCode: 409
  });
  assert.equal((await retention.run()).failed, 1);
  assert.equal(await fs.readFile(payload, "utf8"), "fixture only");
  auditReady = true;
  switchScope = true;
  assert.equal((await retention.run()).failed, 1);
  assert.equal(await fs.readFile(payload, "utf8"), "fixture only");
  switchScope = false;
  process.env.MEDIA_TRASH_SCOPE = pinned;
  await fs.writeFile(target, "recreated");
  assert.equal((await retention.run()).failed, 1);
  assert.equal(await fs.readFile(payload, "utf8"), "fixture only");
  await fs.unlink(target);
  const result = await retention.run();
  assert.equal(result.deleted, 1);
  assert.equal(result.bytes, Buffer.byteLength("fixture only"));
  assert.deepEqual(await store.list(), []);
  assert.ok(await fs.stat(record));
  assert.equal(audits[0].req, null);
  assert.equal(audits[0].options.strict, true);
  assert.equal(audits[0].details.metadata.automatic, true);
});
