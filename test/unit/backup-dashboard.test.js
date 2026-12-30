"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const root = require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "backup-dashboard-"));
process.env.BACKUP_ROOT = root;
test.after(() => fs.rm(root, { recursive: true, force: true }));
const catalog = require("../../services/backupCatalog");
const control = require("../../services/backupControl");
const inventory = require("../../services/backupInventory");
const library = require("../../services/backupLibrary");
const maintenance = require("../../services/backupMaintenance");
const offsite = require("../../services/backupOffsite");
const permissions = require("../../services/adminPermissions");
const recovery = require("../../services/recoveryOverview");

const reader = { user: { role: "user", permissions: { admin: ["backups.read"] } } };
const id = n => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString().replace(/[:.]/g, "-");
const directory = name => ({ name, isDirectory: () => true });

test("backup dashboard guards the entire snapshot and distinguishes an empty library", async t => {
  for (const route of ["overview", "library/dashboard"])
    assert.equal(permissions.forRequest({ method: "GET", path: "/api/admin/backups/" + route }), "backups.read");
  const remote = t.mock.method(offsite, "currentVerification", async () => null);
  t.mock.method(offsite, "settings", () => ({ provider: "s3" }));
  await assert.rejects(maintenance.dashboard({ user: { role: "user" } }), { statusCode: 403 });
  assert.equal(remote.mock.callCount(), 0);
  const result = await maintenance.dashboard(reader);
  assert.deepEqual(result.local, { count: 0, bytes: 0, unknown: 0, pinned: 0, duplicate: 0, latest: null });
  assert.equal(result.overview.latest, null);
  assert.equal(result.overview.verified, null);
  assert.ok(Number.isFinite(Date.parse(result.overview.checkedAt)));
});

test("local filters skip proof reads for excluded archives and only verify lookahead when needed", async t => {
  const rows = Array.from({ length: 28 }, (_, i) => directory(id(i)));
  t.mock.method(catalog, "entries", async () => rows);
  t.mock.method(catalog, "size", async (_, key) => (key === id(0) ? 2048 : 1024));
  const checkedAt = "2026-01-30T00:00:00Z";
  const evidence = t.mock.method(inventory, "evidence", async key =>
    key === id(2) ? null : { intact: key !== id(1), checkedAt }
  );
  const page = query => {
    evidence.mock.resetCalls();
    return library.page({ ...reader, query });
  };
  const first = await page({});
  assert.equal(first.nextCursor, id(3));
  assert.equal(evidence.mock.callCount(), 25);
  assert.ok(first.items.every(row => row.verifiedAt === checkedAt));
  assert.deepEqual((await page({ since: "2026-02-01" })).items, []);
  assert.equal(evidence.mock.callCount(), 0);
  const match = await page({ min: "2048", status: "verified" });
  assert.deepEqual(
    match.items.map(row => row.id),
    [id(0)]
  );
  assert.equal(evidence.mock.callCount(), 1);
  const stale = await page({ q: id(1), status: "unverified" });
  assert.equal(stale.items[0].verifiedAt, null);
  assert.equal(evidence.mock.callCount(), 1);
  const verified = await page({ status: "verified" });
  assert.equal(verified.nextCursor, id(3));
  assert.equal(evidence.mock.callCount(), 28);
  const last = await page({ status: "verified", cursor: verified.nextCursor });
  assert.deepEqual(
    last.items.map(row => row.id),
    [id(0)]
  );
  assert.equal(last.nextCursor, null);
});

test("dashboard skips entries moved after listing and still reports other storage errors", async t => {
  const live = path.join(root, id(1));
  await fs.mkdir(live);
  t.after(() => fs.rm(live, { recursive: true, force: true }));
  const trash = ".backup-trash-1767225600000-00000000-0000-0000-0000-000000000000-" + id(3);
  t.mock.method(catalog, "entries", async () => [directory(id(2)), directory(trash), directory(id(1))]);
  t.mock.method(offsite, "settings", () => ({ provider: "s3" }));
  t.mock.method(offsite, "currentVerification", async () => null);
  const { local, overview } = await maintenance.dashboard({ user: { role: "admin" } });
  assert.equal(local.count, 1);
  assert.equal(local.unknown, 1);
  assert.equal(local.trash, 0);
  assert.equal(overview.latest, id(1));
  t.mock.method(catalog, "size", async () => {
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  });
  await assert.rejects(maintenance.dashboard(reader), { code: "EACCES" });
});

test("backup dashboard and cold duplicate pages agree across cursors, trash and replaced directories", async t => {
  t.mock.method(require("../../services/secretKeyring"), "legacy", () => Buffer.alloc(32, 42));
  t.mock.method(offsite, "settings", () => ({ provider: "s3" }));
  const remote = t.mock.method(offsite, "currentVerification", async () => ({
    id: id(5),
    checkedAt: "2026-02-01T00:00:00Z"
  }));
  const index = async (dir, key, digest) => {
    await fs.mkdir(dir);
    const metadata = {
      id: key,
      files: { sha256: digest },
      source: { sha256: "a".repeat(64) },
      database: { collections: [] }
    };
    await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify(metadata));
    return catalog.size(dir, key, { measure: true });
  };
  let bytes = 0;
  for (let n = 0; n < 27; n++) bytes += await index(path.join(root, id(n)), id(n), (n < 26 ? "b" : "c").repeat(64));
  await fs.mkdir(path.join(root, id(27)));
  const trash = path.join(root, ".backup-trash-1767225600000-00000000-0000-0000-0000-000000000000-" + id(28));
  await index(trash, id(28), "c".repeat(64));
  await library.save(
    "notes-local",
    [0, 27, 28, 29].map(n => [id(n), { pinned: true, note: "private note" }])
  );

  // Drop in-memory summaries to simulate a worker receiving its first filtered request.
  await catalog.entries(path.join(root, id(27)));
  const reads = t.mock.method(fs, "readFile");
  const page = query => library.page({ ...reader, query });
  const first = await page({ status: "duplicate" });
  assert.equal(first.items.length, 25);
  assert.equal(first.nextCursor, id(1));
  assert.ok(first.items.every(row => row.duplicate && row.bytes > 0));
  const second = await page({ status: "duplicate", cursor: first.nextCursor });
  assert.deepEqual(
    second.items.map(row => row.id),
    [id(0)]
  );
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    (await page({ status: "pinned" })).items.map(row => row.id),
    [id(27), id(0)]
  );

  const verified = { id: id(26), checkedAt: "2026-01-30T00:00:00Z" };
  t.mock.method(control, "verificationReceipt", async key =>
    key === verified.id
      ? { checkedAt: verified.checkedAt, result: { success: true, recoveryReady: true }, archiveFingerprint: "test" }
      : null
  );
  t.mock.method(control, "canReplaceArchivedBackup", async key => key === verified.id);
  await catalog.entries(path.join(root, id(27)));
  const list = t.mock.method(fs, "readdir");
  const result = await maintenance.dashboard(reader);
  assert.deepEqual(result.local, { count: 28, bytes, unknown: 1, pinned: 2, duplicate: 26, latest: id(27) });
  assert.equal(result.overview.latest, result.local.latest);
  assert.deepEqual(result.verified, verified);
  assert.deepEqual(result.verifiedRemote, result.overview.offsite);
  assert.equal(remote.mock.callCount(), 1);
  assert.equal(list.mock.calls.filter(call => call.arguments[0] === root).length, 1);
  assert.equal(
    reads.mock.calls.some(call => path.basename(call.arguments[0]) === "backup.json"),
    false
  );
  assert.equal(JSON.stringify(result).includes("private note"), false);
  const standalone = await recovery.overview();
  assert.deepEqual(result.overview, { ...standalone, checkedAt: result.overview.checkedAt });

  await fs.rename(path.join(root, id(0)), path.join(root, "old"));
  await fs.mkdir(path.join(root, id(0)));
  const updated = await maintenance.dashboard({ user: { role: "admin" } });
  assert.equal(updated.local.duplicate, 25);
  assert.equal(updated.local.unknown, 2);
  assert.equal(updated.local.trash, 1);
  assert.equal((await page({ status: "duplicate" })).nextCursor, null);
});
