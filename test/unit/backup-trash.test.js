"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const fixtureRoot = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "qit-backup-trash-policy-"));
process.env.BACKUP_ROOT = fixtureRoot;
test.after(() => fs.rm(fixtureRoot, { recursive: true, force: true }));
const trash = require("../../services/backupTrash");
const { createStore } = trash;

test("local backup quarantine preserves fixture bytes, refuses collisions and invalid verification", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-trash-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-01T00-00-00-000Z";
  const source = path.join(root, id);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "fixture.txt"), "immutable test content");
  const store = createStore(root);
  await assert.rejects(() => store.move("../invalid"), { statusCode: 400 });
  const moved = await store.move(id);
  assert.equal((await store.list()).items[0].handle, moved.handle);
  assert.equal((await fs.readdir(root)).includes(id), false);
  await assert.rejects(() => store.recover(moved.handle, async () => false), { statusCode: 409 });
  await fs.mkdir(source);
  await assert.rejects(() => store.recover(moved.handle, async () => true), { statusCode: 409 });
  await fs.rmdir(source);
  await store.recover(moved.handle, async (dir, expected) => {
    assert.equal(expected, id);
    return (await fs.readFile(path.join(dir, "fixture.txt"), "utf8")) === "immutable test content";
  });
  assert.equal(await fs.readFile(path.join(source, "fixture.txt"), "utf8"), "immutable test content");
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(() => store.recover(moved.handle, async () => true), { statusCode: 404 });
});
test("quarantine ignores ordinary directories and refuses symbolic link fixtures", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-trash-link-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-02T00-00-00-000Z";
  await fs.mkdir(path.join(root, "target"));
  await fs.symlink(path.join(root, "target"), path.join(root, id));
  const store = createStore(root);
  await assert.rejects(() => store.move(id), { statusCode: 404 });
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(() => store.list({ limit: 101 }), { statusCode: 400 });
  await assert.rejects(() => store.list({ cursor: "../invalid" }), { statusCode: 400 });
});

test("local purge requires grace and guard; pending deletion is visible and cannot be restored", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-purge-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-01T00-00-00-000Z";
  const source = path.join(root, id);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "fixture.txt"), "fixture");
  const store = createStore(root);
  const moved = await store.move(id);
  const guard = async () => {};
  assert.equal((await store.list()).items[0].purgeAllowed, false);
  await assert.rejects(() => store.purge(moved.handle, guard), { statusCode: 409 });
  const aged = String(Date.now() - 31 * 86400000) + moved.handle.slice(13);
  const dir = path.join(root, ".backup-trash-" + aged);
  await fs.rename(path.join(root, ".backup-trash-" + moved.handle), dir);
  await assert.rejects(
    () =>
      store.purge(aged, async () => {
        throw Error("no verified alternative");
      }),
    /no verified alternative/
  );
  await fs.mkdir(source);
  await assert.rejects(() => store.purge(aged, guard), { statusCode: 409 });
  await fs.rmdir(source);
  let checks = 0;
  await assert.rejects(
    () =>
      store.purge(aged, guard, () => {
        if (++checks === 2) throw Error("lease lost");
      }),
    /lease lost/
  );
  const pending = (await store.list()).items[0];
  assert.equal(pending.purgePending, true);
  assert.equal(pending.purgeAllowed, true);
  await assert.rejects(() => store.recover(aged, async () => true), { statusCode: 404 });
  const old = path.join(root, id + ".download.tar.gz");
  const other = path.join(root, id + "1.download.tar.gz");
  await fs.writeFile(old, "old");
  await fs.writeFile(other, "other");
  await store.purge(aged, async (record, retry) => {
    assert.equal(retry, true);
    assert.equal(record.id, id);
  });
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(fs.stat(old), { code: "ENOENT" });
  assert.equal(await fs.readFile(other, "utf8"), "other");
  await assert.rejects(() => store.purge(aged, guard), { statusCode: 404 });
});

test("fast archive requires signed, current recovery evidence and keeps protected backups in inventory", async t => {
  const backup = require("../../services/backup");
  const control = require("../../services/backupControl");
  const ids = Array.from({ length: 4 }, (_, i) => "2044-01-0" + (i + 1) + "T00-00-00-000Z");
  const [oldest, recovering, lastVerified, newest] = ids;
  t.after(async () => {
    for (const id of ids) await fs.rm(backup.backupDirectory(id), { recursive: true, force: true });
  });
  const req = { user: { role: "admin", _id: "fixture" } };
  t.mock.method(require("../../services/secretKeyring"), "legacy", () => Buffer.alloc(32, 42));
  t.mock.method(require("../../services/config"), "get", () => ({ id: lastVerified, success: true, source: "local" }));
  t.mock.method(require("../../services/operationLock"), "run", (_kind, work) => work({ assert() {} }));
  t.mock.method(require("../../services/systemTasks"), "observe", (_meta, work) => work());
  const audit = t.mock.method(require("../../services/audit"), "record", async () => {});
  for (const id of ids) await fs.mkdir(backup.backupDirectory(id));
  const sparse = await fs.open(path.join(backup.backupDirectory(oldest), "files.tar.gz"), "w");
  await sparse.truncate(1024 ** 3);
  await sparse.close();
  const replacement = backup.backupDirectory(newest);
  const artifact = path.join(replacement, "mongodb", "fixture.ndjson");
  await fs.mkdir(path.dirname(artifact));
  await fs.writeFile(path.join(replacement, "backup.json"), "{}");
  await fs.writeFile(path.join(replacement, "mongodb", "manifest.json"), "{}");
  await fs.writeFile(artifact, "{}\n");
  const inspection = t.mock.method(backup, "inspect", async id => {
    assert.equal(id, newest);
    return { restorable: true, recoveryReady: true, collections: [{ name: "fixture" }] };
  });
  const checksums = t.mock.method(backup, "checksumFile", backup.checksumFile);
  await control.atomic(path.join(control.root(), "jobs", "a".repeat(32) + ".json"), {
    backupId: recovering,
    status: "queued"
  });

  const missingReceipt = { reason: "verification", verifyId: newest };
  const unverifiedError = { statusCode: 409, i18nKey: "frontend.trash.local_backup_replacement_unverified" };
  const available = async id => (await trash.archiveAvailability(req, [{ id }]))[0].archiveBlock;
  assert.deepEqual(await available(oldest), missingReceipt);
  await assert.rejects(() => trash.archive(req, oldest), unverifiedError);
  await control.recordVerification(newest, { success: true, recoveryReady: false });
  assert.deepEqual(await available(oldest), missingReceipt);
  await control.recordVerification(newest, { success: true, recoveryReady: true });
  assert.equal(await available(oldest), null);
  assert.equal((await available(recovering)).reason, "recoveryJob");
  assert.equal((await available(lastVerified)).reason, "verified");
  assert.equal((await available(newest)).reason, "newest");
  await assert.rejects(() => trash.archive(req, recovering), {
    statusCode: 409,
    i18nKey: "frontend.trash.local_backup_protected_recovery"
  });

  await fs.writeFile(artifact, "[]\n");
  assert.deepEqual(await available(oldest), missingReceipt);
  await assert.rejects(() => trash.archive(req, oldest), unverifiedError);
  const signed = await control.recordVerification(newest, { success: true, recoveryReady: true });
  const receiptPath = path.join(control.root(), "verified", newest + ".json");
  const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
  await fs.writeFile(receiptPath, JSON.stringify({ ...receipt, archiveFingerprint: "0".repeat(64) }));
  assert.deepEqual(await available(oldest), missingReceipt);
  await fs.writeFile(receiptPath, JSON.stringify(receipt));
  assert.equal(receipt.archiveFingerprint, signed.archiveFingerprint);

  const previousInspections = inspection.mock.callCount();
  const previousChecksums = checksums.mock.callCount();
  const started = performance.now();
  const record = await trash.archive(req, oldest);
  t.diagnostic(`Moved a 1 GiB sparse file in ${(performance.now() - started).toFixed(1)} ms`);
  assert.equal(record.id, oldest);
  assert.equal(await fs.stat(backup.backupDirectory(oldest)).catch(() => null), null);
  const archived = path.join(fixtureRoot, ".backup-trash-" + record.handle, "files.tar.gz");
  assert.equal((await fs.stat(archived)).size, 1024 ** 3);
  assert.equal(inspection.mock.callCount(), previousInspections);
  assert.equal(checksums.mock.callCount(), previousChecksums);
  assert.equal(audit.mock.calls[0].arguments[1].metadata.verifiedAlternative, newest);
});

test("both retention paths protect the last local recovery point after an offsite verification", async t => {
  const backup = require("../../services/backup");
  const control = require("../../services/backupControl");
  const config = require("../../services/config");
  const [old, good, broken] = [1, 2, 3].map(day => "2050-01-0" + day + "T00-00-00-000Z");
  const database = { formatVersion: 2, encoding: "mongodb-ejson", collections: [] };
  const createdAt = "2020-01-01T00:00:00Z";
  for (const id of [old, good, broken]) {
    const dir = backup.backupDirectory(id);
    await fs.mkdir(path.join(dir, "mongodb"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "backup.json"),
      JSON.stringify({ id, createdAt, database: id === broken ? {} : database })
    );
    await fs.writeFile(path.join(dir, "mongodb", "manifest.json"), JSON.stringify(id === broken ? {} : database));
  }
  t.after(async () => {
    for (const id of [old, good, broken]) await fs.rm(backup.backupDirectory(id), { recursive: true, force: true });
  });
  t.mock.method(config, "get", key =>
    key === "backup_last_verification" ? { success: true, source: "offsite", id: broken } : null
  );
  t.mock.method(require("../../services/operationLock"), "run", (_kind, work) => work({ assert() {} }));
  t.mock.method(control, "canReplaceArchivedBackup", async id => id === good);
  t.mock.method(control, "verification", async id =>
    id === good ? { result: { success: true, recoveryReady: true } } : null
  );
  assert.equal((await backup.inspect(good)).restorable, true);
  assert.deepEqual(
    backup
      .cleanupCandidates(
        [
          { id: broken, createdAt },
          { id: good, createdAt, database },
          { id: old, createdAt, database }
        ],
        Date.now()
      )
      .map(x => x.id),
    [old]
  );
  const plan = await backup.cleanupPlan({ before: Date.now(), keep: 1 });
  assert.deepEqual(
    plan.candidates.map(x => x.id),
    [old]
  );
  let checks = 0;
  control.canReplaceArchivedBackup.mock.mockImplementation(async id => id === good && ++checks === 1);
  await assert.rejects(backup.prune(1), { statusCode: 409 });
  assert.equal((await backup.inspect(old)).exists, true);
  control.canReplaceArchivedBackup.mock.mockImplementation(async id => id === good);
  assert.deepEqual((await backup.removeOlderThan(30)).ids, [old]);
  assert.deepEqual(await backup.prune(1), []);
  assert.equal((await backup.inspect(good)).restorable, true);
  assert.equal((await backup.inspect(broken)).exists, true);
});

test("undo restores checksummed database-only backups and refuses lost original components", async t => {
  const backup = require("../../services/backup");
  const id = "2051-01-01T00-00-00-000Z";
  const dir = backup.backupDirectory(id);
  const req = { user: { role: "admin", _id: "fixture" } };
  t.mock.method(require("../../services/operationLock"), "run", (_kind, work) => work({ assert() {} }));
  t.mock.method(require("../../services/systemTasks"), "observe", (_meta, work) => work());
  t.mock.method(require("../../services/audit"), "record", async () => {});
  const data = '{"_id":1}\n';
  const database = {
    formatVersion: 2,
    encoding: "mongodb-ejson",
    checksumAlgorithm: "sha256",
    collections: [
      {
        name: "test",
        documents: 1,
        bytes: data.length,
        sha256: require("node:crypto").createHash("sha256").update(data).digest("hex")
      }
    ]
  };
  await fs.mkdir(path.join(dir, "mongodb"), { recursive: true });
  await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify({ id, database }));
  await fs.writeFile(path.join(dir, "mongodb", "manifest.json"), JSON.stringify(database));
  await fs.writeFile(path.join(dir, "mongodb", "test.ndjson"), data);
  const store = createStore(fixtureRoot);
  t.mock.method(require("../../services/backupTransfer"), "reservedBytes", async () => 0);
  const archive1 = await backup.archiveUnlocked(id);
  const archive2 = await backup.archiveUnlocked(id);
  assert.notEqual(archive1.path, archive2.path);
  await archive1.cleanup();
  await archive1.cleanup();
  await assert.rejects(fs.stat(archive1.path), { code: "ENOENT" });
  assert.ok((await fs.stat(archive2.path)).size > 0);
  await archive2.cleanup();
  const moved = await store.move(id);
  const record = await trash.recover(req, moved.handle);
  assert.equal(record.id, id);
  assert.equal((await backup.inspect(id)).recoveryReady, false);
  await fs.writeFile(path.join(dir, "files.tar.gz"), "file");
  const next = await store.move(id);
  await fs.unlink(path.join(fixtureRoot, ".backup-trash-" + next.handle, "files.tar.gz"));
  await assert.rejects(trash.recover(req, next.handle), { statusCode: 409 });
});

test("early local purge binds the exact handle and verified replacement without reading archive contents", async t => {
  const backup = require("../../services/backup");
  const control = require("../../services/backupControl");
  const config = require("../../services/config");
  const req = { user: { role: "admin", _id: "fixture" } };
  const [old, replacement, changed] = [1, 2, 3].map(day => "2054-01-0" + day + "T00-00-00-000Z");
  const source = backup.backupDirectory(old);
  const replacementDir = backup.backupDirectory(replacement);
  await fs.mkdir(source);
  await fs.mkdir(replacementDir);
  t.after(() => fs.rm(replacementDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(source, "fixture.txt"), "fixture");
  const record = await createStore(fixtureRoot).move(old);
  const payload = path.join(fixtureRoot, ".backup-trash-" + record.handle, "fixture.txt");
  t.mock.method(require("../../services/operationLock"), "run", (_kind, work) => work({ assert() {} }));
  t.mock.method(require("../../services/systemTasks"), "observe", (_meta, work) => work());
  t.mock.method(config, "load", async () => {});
  t.mock.method(control, "lastVerifiedLocal", () => null);
  t.mock.method(control, "protectedBackupIds", async () => new Set(protectedTarget ? [old] : []));
  let verified = false,
    protectedTarget = false,
    auditDenied = false;
  t.mock.method(control, "canReplaceArchivedBackup", async () => verified);
  t.mock.method(control, "verification", () => assert.fail("unexpected content verification"));
  t.mock.method(backup, "inspect", () => assert.fail("unexpected archive inspection"));
  t.mock.method(backup, "page", () => assert.fail("unexpected inventory page"));
  const audit = t.mock.method(require("../../services/audit"), "record", async (_req, entry) => {
    if (auditDenied && entry.action === "backup.trash_purge_requested") throw Error("audit unavailable");
  });
  const confirm = "PURGE EARLY " + record.handle;
  const erase = () => trash.earlyPurge(req, record.handle, confirm, replacement);
  await assert.rejects(trash.purge(req, record.handle, "PURGE " + record.handle), { statusCode: 409 });
  await assert.rejects(
    trash.retentionPurge(record, () => {}),
    { statusCode: 409 }
  );
  await assert.rejects(trash.earlyPurge(req, record.handle, "PURGE EARLY wrong", replacement), { statusCode: 400 });
  await assert.rejects(trash.earlyPurge({ user: { role: "user" } }, record.handle, confirm, replacement), {
    statusCode: 403
  });
  await assert.rejects(trash.previewEarlyPurge(req, record.handle), { statusCode: 409 });
  await assert.rejects(erase(), { statusCode: 409 });
  verified = true;
  const preview = await trash.previewEarlyPurge(req, record.handle);
  assert.equal(preview.id, old);
  assert.equal(preview.replacement, replacement);
  assert.equal(preview.estimatedBytes, (await fs.stat(payload)).blocks * 512);
  await fs.mkdir(backup.backupDirectory(changed));
  await assert.rejects(erase(), { statusCode: 409 });
  await fs.rmdir(backup.backupDirectory(changed));
  protectedTarget = true;
  await assert.rejects(erase(), { statusCode: 409 });
  protectedTarget = false;
  auditDenied = true;
  await assert.rejects(erase(), /audit unavailable/);
  assert.equal(await fs.readFile(payload, "utf8"), "fixture");
  auditDenied = false;
  assert.equal((await erase()).id, old);
  await assert.rejects(fs.stat(payload), { code: "ENOENT" });
  assert.ok(await fs.stat(replacementDir));
  assert.equal(audit.mock.calls.at(-2).arguments[2].strict, true);
  assert.equal(audit.mock.calls.at(-1).arguments[1].metadata.early, true);
});

test("batch purge validates every handle, shares the signed evidence and skips protected or stale rows", async t => {
  const backup = require("../../services/backup");
  const control = require("../../services/backupControl");
  const store = createStore(fixtureRoot);
  const ids = Array.from({ length: 6 }, (_, i) => "2060-01-0" + (i + 1) + "T00-00-00-000Z");
  const [first, protectedId, second, stale, untouched, replacement] = ids;
  const req = { user: { role: "admin", _id: "fixture" } };
  for (const id of ids) await fs.mkdir(backup.backupDirectory(id));
  const rows = [];
  for (const id of ids.slice(0, -1)) rows.push(await store.move(id));
  const handles = rows.slice(0, 4).map(row => row.handle);
  await store.recover(handles[3], async () => true);
  const dir = backup.backupDirectory(replacement);
  await fs.mkdir(path.join(dir, "mongodb"));
  await fs.writeFile(path.join(dir, "backup.json"), "{}");
  await fs.writeFile(path.join(dir, "mongodb/manifest.json"), "{}");
  const artifact = path.join(dir, "files.tar.gz");
  const file = await fs.open(artifact, "w");
  await file.truncate(1024 ** 3);
  await file.close();
  t.mock.method(require("../../services/secretKeyring"), "legacy", () => Buffer.alloc(32, 42));
  const inspect = t.mock.method(backup, "inspect", async () => ({
    restorable: true,
    recoveryReady: true,
    collections: []
  }));
  const checksums = t.mock.method(backup, "checksumFile", backup.checksumFile);
  const lock = t.mock.method(require("../../services/operationLock"), "run", (_kind, work) => work({ assert() {} }));
  t.mock.method(require("../../services/systemTasks"), "observe", (_meta, work) => work());
  const load = t.mock.method(require("../../services/config"), "load", async () => {});
  const audit = t.mock.method(require("../../services/audit"), "record", async () => {});
  const jobs = t.mock.method(control, "protectedBackupIds", async () => new Set([protectedId]));
  const proof = t.mock.method(control, "canReplaceArchivedBackup", control.canReplaceArchivedBackup);
  t.mock.method(control, "lastVerifiedLocal", () => replacement);
  const run = (selected, early = true) =>
    trash.purgeBatch(
      {
        ...req,
        body: { handles: selected, confirm: (early ? "PURGE EARLY " : "PURGE ") + selected.join(" "), replacement }
      },
      early
    );
  await assert.rejects(trash.purgeBatch({ user: { role: "user" } }), { statusCode: 403 });
  for (const invalid of [[], Array(51).fill(handles[0]), [handles[0], handles[0]], [handles[0], "../invalid"]])
    await assert.rejects(run(invalid), { statusCode: 400 });
  await assert.rejects(trash.purgeBatch({ ...req, body: { handles, confirm: "PURGE " + handles[0] } }), {
    statusCode: 400
  });
  assert.equal(lock.mock.callCount(), 0);
  assert.equal((await store.list()).replacement, replacement);
  await control.recordVerification(replacement, { success: true, recoveryReady: true });
  assert.ok((await run(handles, false)).items.every(item => item.status === "blocked"));
  await fs.appendFile(artifact, "changed");
  assert.ok((await run(handles)).items.every(item => item.status === "blocked"));
  assert.equal(audit.mock.callCount(), 0);
  await control.recordVerification(replacement, { success: true, recoveryReady: true });
  for (const method of [proof, jobs, lock, load, inspect, checksums]) method.mock.resetCalls();
  const result = await run(handles);
  assert.deepEqual(
    result.items.map(row => [row.id, row.status]),
    [
      [first, "purged"],
      [protectedId, "blocked"],
      [second, "purged"],
      [stale, "blocked"]
    ]
  );
  assert.deepEqual(
    [proof, jobs, lock, load, inspect, checksums].map(method => method.mock.callCount()),
    [1, 1, 1, 1, 0, 0]
  );
  assert.deepEqual(
    audit.mock.calls.filter(call => call.arguments[2]?.strict).map(call => call.arguments[1].target),
    [first, second]
  );
  assert.deepEqual(
    (await store.list()).items
      .filter(row => ids.includes(row.id))
      .map(row => row.id)
      .sort(),
    [protectedId, untouched]
  );
  assert.ok(await fs.stat(backup.backupDirectory(stale)));
  assert.ok(await fs.stat(artifact));
});

test("batch routes require backup deletion plus trash write; uncertain outcomes and lost leases stop the batch", async () => {
  const permissions = require("../../services/adminPermissions");
  const offsite = require("../../services/backupOffsite");
  for (const suffix of ["trash/purge", "trash/early-purge", "offsite/trash/purge"]) {
    const path = "/api/admin/backups/" + suffix;
    assert.equal(permissions.forRequest({ path, method: "POST" }), "backups.delete");
    for (const grants of [["backups.delete"], ["trash.write"], ["backups.read", "trash.read"]]) {
      const req = { user: { role: "user", permissions: { admin: grants } } };
      const result = suffix.startsWith("offsite")
        ? offsite.trashPurgeBatch(req)
        : trash.purgeBatch(req, suffix.includes("early"));
      await assert.rejects(result, { statusCode: 403 });
    }
  }
  const batch = require("../../services/backupTrashBatch");
  const AppError = require("../../services/appError");
  for (const lost of [false, true]) {
    let calls = 0;
    const stop = new AppError(lost ? 409 : 503, lost ? "admin.backup_busy" : "errors.audit_unavailable");
    await assert.rejects(
      batch.run(
        [{ id: "one" }, { id: "two" }],
        async () => {
          calls++;
          throw stop;
        },
        () => {
          if (lost && calls) throw stop;
        }
      ),
      error => error === stop
    );
    assert.equal(calls, 1);
  }
});
