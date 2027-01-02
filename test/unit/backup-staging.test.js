"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { gunzipSync } = require("node:zlib");

// Keep every fixture outside the checkout; this process owns only this root.
const root = sync.mkdtempSync(path.join(os.tmpdir(), "backup-staging-test-"));
process.env.BACKUP_ROOT = root;
process.env.BACKUP_ENCRYPTION_KEY = "22".repeat(32);
delete process.env.BACKUP_KEYRING_FILE;
const mongoose = require("mongoose");
const backup = require("../../services/backup");
const policy = require("../../services/backupUploadPolicy");
const operationLock = require("../../services/operationLock");
const { safeBackupId } = require("../../services/backupFormat");

test.afterEach(async () => {
  for (const entry of await fs.readdir(root)) await fs.rm(path.join(root, entry), { recursive: true, force: true });
});
test.after(async () => fs.rm(root, { recursive: true, force: true }));

async function sourceFixture(version = "1.2.3") {
  const source = path.join(root, ".source-fixture");
  const archive = path.join(root, ".fixture.tar.gz");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "package.json"), JSON.stringify({ version }));
  execFileSync("tar", ["-czf", archive, "-C", source, "."]);
  return archive;
}

function captureFixture(t, { assertFence = () => {}, available = async () => 512 * 1024 ** 2 } = {}) {
  t.mock.method(operationLock, "run", async (_kind, work) => work({ assert: assertFence }));
  for (const service of ["writeGate", "cron", "emailOutbox", "backgroundWrites"])
    t.mock.method(require("../../services/" + service), "drain", async () => {});
  t.mock.method(require("../../services/backupOffsite"), "settings", () => ({ enabled: false }));
  t.mock.method(policy, "available", available);
  const opened = new Set();
  t.mock.method(mongoose.connection, "getClient", () => ({
    startSession(options) {
      assert.equal(options.snapshot, true);
      const session = {
        async endSession() {
          assert.ok(opened.delete(session));
        }
      };
      opened.add(session);
      return session;
    }
  }));
  const old = mongoose.connection.db;
  mongoose.connection.db = {
    listCollections: () => ({ toArray: async () => [{ name: "testrecords", options: {} }] }),
    collection: () => ({
      indexes: async () => [{ v: 2, key: { _id: 1 }, name: "_id_" }],
      async *find(_filter, { session }) {
        assert.ok(opened.has(session));
        yield { _id: "one", value: "test" };
      }
    })
  };
  t.after(() => {
    mongoose.connection.db = old;
    assert.equal(opened.size, 0, "snapshot sessions are closed on success and failure");
  });
}

test("capture stages are private, orphan cleanup is scoped, and downloads publish atomically", async t => {
  const source = await sourceFixture();
  const orphan = path.join(root, ".capture-" + crypto.randomUUID());
  const orphanArchive = path.join(root, ".archive-" + crypto.randomUUID() + ".tmp");
  const unrelated = path.join(root, ".capture-not-owned");
  const symlink = path.join(root, ".capture-" + crypto.randomUUID());
  await fs.mkdir(orphan);
  await fs.writeFile(path.join(orphan, "partial"), "partial");
  await fs.writeFile(orphanArchive, "partial");
  await fs.mkdir(unrelated);
  await fs.symlink(unrelated, symlink);
  let sawPrivate = false,
    failCapacity = false;
  const requireSpace = policy.requireSpace.bind(policy);
  t.mock.method(policy, "requireSpace", async (...args) => {
    if (failCapacity) throw new Error("synthetic_capacity");
    return requireSpace(...args);
  });
  captureFixture(t, {
    available: async () => {
      const entries = await fs.readdir(root, { withFileTypes: true });
      if (entries.some(entry => entry.isDirectory() && /^\.capture-[a-f0-9-]{36}$/.test(entry.name))) {
        sawPrivate = true;
        assert.equal((await backup.list()).length, 0, "private capture must not be listed");
      }
      return 512 * 1024 ** 2;
    }
  });
  const item = await backup.create({ pruneAfter: false, sourceArchive: source });
  assert.equal(sawPrivate, true);
  await assert.rejects(fs.stat(orphan), { code: "ENOENT" });
  await assert.rejects(fs.stat(orphanArchive), { code: "ENOENT" });
  assert.equal((await fs.lstat(symlink)).isSymbolicLink(), true);
  assert.equal((await fs.stat(unrelated)).isDirectory(), true);
  assert.equal((await backup.inspect(item.id)).provenance.trusted, true);
  assert.deepEqual(
    (await backup.list()).map(row => row.id),
    [item.id]
  );

  const first = await backup.archiveUnlocked(item.id);
  const original = await fs.readFile(first.path);
  assert.ok(gunzipSync(original).length > 0);
  const reader = await fs.open(first.path, "r");
  try {
    const oldInode = (await reader.stat()).ino;
    const second = await backup.archiveUnlocked(item.id);
    assert.notEqual(first.path, second.path);
    assert.notEqual((await fs.stat(second.path)).ino, oldInode);
    assert.equal((await fs.stat(first.path)).ino, oldInode, "open downloads must retain their old inode");
    await second.cleanup();
    await assert.rejects(fs.stat(second.path), { code: "ENOENT" });
    assert.deepEqual(await reader.readFile(), original);
  } finally {
    await reader.close();
  }
  const replacement = await fs.readFile(first.path);
  assert.deepEqual(replacement, original);
  failCapacity = true;
  await assert.rejects(backup.archiveUnlocked(item.id), /synthetic_capacity/);
  assert.deepEqual(await fs.readFile(first.path), replacement, "a failed archive must not truncate the published one");
  assert.equal(
    (await fs.readdir(root)).some(name => /^\.archive-.*\.tmp$/.test(name)),
    false
  );
});

test("a lost capture fence removes its stage without publishing", async t => {
  const source = await sourceFixture();
  let lost = false;
  captureFixture(t, {
    assertFence: () => {
      if (lost) throw new Error("capture_fence_lost");
    }
  });
  const copy = fs.copyFile.bind(fs);
  t.mock.method(fs, "copyFile", async (...args) => {
    await copy(...args);
    lost = true;
  });
  await assert.rejects(backup.create({ pruneAfter: false, sourceArchive: source }), /capture_fence_lost/);
  assert.deepEqual(await backup.list(), []);
  assert.equal(
    (await fs.readdir(root)).some(name => name.startsWith(".capture-")),
    false
  );
});

test("a backup id collision cannot replace the existing directory", async t => {
  const source = await sourceFixture();
  captureFixture(t);
  const mkdir = fs.mkdir.bind(fs);
  let existing;
  t.mock.method(fs, "mkdir", async (directory, ...args) => {
    if (typeof directory === "string" && path.dirname(directory) === root && safeBackupId(path.basename(directory))) {
      existing = directory;
      await mkdir(directory);
      await fs.writeFile(path.join(directory, "do-not-replace"), "original");
    }
    return mkdir(directory, ...args);
  });
  await assert.rejects(backup.create({ pruneAfter: false, sourceArchive: source }), { code: "EEXIST" });
  assert.ok(existing);
  assert.equal(await fs.readFile(path.join(existing, "do-not-replace"), "utf8"), "original");
  assert.equal(
    (await fs.readdir(root)).some(name => name.startsWith(".capture-")),
    false
  );
});

test("a copied source must match the exact archive that was previously checked", async t => {
  const source = await sourceFixture();
  captureFixture(t);
  await assert.rejects(
    backup.create({ pruneAfter: false, sourceArchive: source, sourceArchiveSha256: "0".repeat(64) }),
    /backup_source_checksum_mismatch/
  );
  assert.deepEqual(await backup.list(), []);
  assert.equal(
    (await fs.readdir(root)).some(name => name.startsWith(".capture-")),
    false
  );
});

test("a lost fence after publication reports the ID and a source-upload retry reuses that exact point", async t => {
  const source = await sourceFixture();
  const sha256 = await backup.checksumFile(source);
  const AppError = require("../../services/appError");
  let lost = false,
    inject = true,
    publishedId;
  captureFixture(t, {
    assertFence: () => {
      if (lost) throw new AppError(409, "admin.backup_busy");
    }
  });
  const rename = fs.rename.bind(fs);
  t.mock.method(fs, "rename", async (from, to) => {
    await rename(from, to);
    if (
      inject &&
      path.dirname(from) === root &&
      path.basename(from).startsWith(".capture-") &&
      path.dirname(to) === root &&
      safeBackupId(path.basename(to))
    ) {
      inject = false;
      lost = true;
    }
  });
  const options = {
    pruneAfter: false,
    reason: "source-upload:" + "a".repeat(32),
    dedupeReason: true,
    sourceArchive: source,
    sourceArchiveSha256: sha256
  };
  await assert.rejects(backup.create(options), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    assert.equal(error.cause.i18nKey, "admin.backup_busy");
    assert.ok(safeBackupId(error.publishedBackupId));
    publishedId = error.publishedBackupId;
    return true;
  });
  assert.equal((await backup.inspect(publishedId)).recoveryReady, true);
  assert.equal((await backup.inspect(publishedId)).provenance.trusted, true);
  lost = false;
  const retried = await backup.create(options);
  assert.equal(retried.id, publishedId);
  assert.equal(retried.deduplicated, true);
  assert.deepEqual(
    (await backup.list()).map(item => item.id),
    [publishedId]
  );
  await assert.rejects(backup.create({ ...options, sourceArchiveSha256: "f".repeat(64) }), /source_upload_ambiguous/);
  assert.deepEqual(
    (await backup.list()).map(item => item.id),
    [publishedId]
  );
});

test("a fence lost at lease release also reports the published backup", async t => {
  const source = await sourceFixture();
  const AppError = require("../../services/appError");
  captureFixture(t);
  operationLock.run.mock.mockImplementation(async (_kind, work) => {
    await work({ assert() {} });
    throw new AppError(409, "admin.backup_busy");
  });
  let publishedId;
  await assert.rejects(backup.create({ pruneAfter: false, sourceArchive: source }), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    publishedId = error.publishedBackupId;
    return Boolean(safeBackupId(publishedId));
  });
  assert.equal((await backup.inspect(publishedId)).recoveryReady, true);
});

test("retention failure after publication does not turn a complete backup into a silent failure", async t => {
  const source = await sourceFixture();
  captureFixture(t);
  let published = false,
    failedPrune = false;
  const rename = fs.rename.bind(fs),
    readdir = fs.readdir.bind(fs);
  t.mock.method(fs, "rename", async (from, to) => {
    await rename(from, to);
    if (path.dirname(from) === root && path.basename(from).startsWith(".capture-") && safeBackupId(path.basename(to)))
      published = true;
  });
  t.mock.method(fs, "readdir", async (directory, options) => {
    if (published && !failedPrune && directory === root && options?.withFileTypes) {
      failedPrune = true;
      throw new Error("synthetic_prune_failure");
    }
    return readdir(directory, options);
  });
  const created = await backup.create({ pruneAfter: true, sourceArchive: source });
  assert.equal(failedPrune, true);
  assert.equal((await backup.inspect(created.id)).recoveryReady, true);
});

test("only old, empty and unprotected ID reservations are cleaned under the lease", async t => {
  const source = await sourceFixture();
  captureFixture(t);
  const created = await backup.create({ pruneAfter: false, sourceArchive: source });
  const old = "2000-01-01T00-00-00-000Z-000001",
    protectedId = "2000-01-02T00-00-00-000Z-000002",
    nonempty = "2000-01-03T00-00-00-000Z-000003",
    fresh = "2000-01-04T00-00-00-000Z-000004",
    link = "2000-01-05T00-00-00-000Z-000005";
  for (const id of [old, protectedId, nonempty, fresh]) await fs.mkdir(path.join(root, id));
  await fs.writeFile(path.join(root, nonempty, "keep"), "important");
  await fs.symlink(path.join(root, nonempty), path.join(root, link));
  for (const id of [old, protectedId, nonempty]) await fs.utimes(path.join(root, id), new Date(0), new Date(0));
  t.mock.method(require("../../services/backupControl"), "protectedBackup", async id => id === protectedId);
  await backup.archiveUnlocked(created.id);
  await assert.rejects(fs.lstat(path.join(root, old)), { code: "ENOENT" });
  assert.equal((await fs.stat(path.join(root, protectedId))).isDirectory(), true);
  assert.equal(await fs.readFile(path.join(root, nonempty, "keep"), "utf8"), "important");
  assert.equal((await fs.stat(path.join(root, fresh))).isDirectory(), true);
  assert.equal((await fs.lstat(path.join(root, link))).isSymbolicLink(), true);
});

test("age-based retention rechecks the lease immediately before deleting a candidate", async t => {
  const oldest = "2000-01-01T00-00-00-000Z-000001",
    newest = "2000-01-02T00-00-00-000Z-000002";
  for (const [id, createdAt] of [
    [oldest, "2000-01-01"],
    [newest, "2000-01-02"]
  ]) {
    await fs.mkdir(path.join(root, id));
    await fs.writeFile(path.join(root, id, "backup.json"), JSON.stringify({ id, createdAt }));
  }
  let lost = false;
  t.mock.method(operationLock, "run", async (_kind, work) =>
    work({
      assert: () => {
        if (lost) throw new Error("retention_fence_lost");
      }
    })
  );
  const control = require("../../services/backupControl");
  assert.equal((await backup.removeOlderThan(30)).deleted, 0, "an unverified replacement cannot authorize deletion");
  t.mock.method(control, "canReplaceArchivedBackup", async id => id === newest);
  t.mock.method(control, "verification", async id =>
    id === newest ? { result: { success: true, recoveryReady: true } } : null
  );
  const access = fs.access.bind(fs);
  t.mock.method(fs, "access", async file => {
    await access(file);
    if (file === path.join(root, oldest)) lost = true;
  });
  await assert.rejects(backup.removeOlderThan(30), /retention_fence_lost/);
  assert.equal((await fs.stat(path.join(root, oldest))).isDirectory(), true);
});

test("source-upload finish reconciles a lost publication fence without creating a second backup", async t => {
  const source = await sourceFixture(require("../../package.json").version);
  const bytes = await fs.readFile(source);
  const transfer = require("../../services/backupTransfer");
  const AppError = require("../../services/appError");
  let lost = false,
    inject = true,
    publishedId;
  captureFixture(t);
  const item = await transfer.create(
    {
      kind: "source",
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex")
    },
    "owner"
  );
  await transfer.append(item.id, "owner", { offset: 0, data: bytes.toString("base64") });
  const rename = fs.rename.bind(fs);
  t.mock.method(fs, "rename", async (from, to) => {
    await rename(from, to);
    if (
      inject &&
      path.dirname(from) === root &&
      path.basename(from).startsWith(".capture-") &&
      safeBackupId(path.basename(to))
    ) {
      inject = false;
      lost = true;
    }
  });
  const assertFence = () => {
    if (lost) throw new AppError(409, "admin.backup_busy");
  };
  await assert.rejects(transfer.finish(item.id, "owner", { assert: assertFence }), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    publishedId = error.publishedBackupId;
    return Boolean(safeBackupId(publishedId));
  });
  lost = false;
  const result = await transfer.finish(item.id, "owner", { assert: assertFence });
  assert.equal(result.id, publishedId);
  assert.equal(result.duplicate, true);
  assert.equal(result.requiresVerification, true);
  assert.deepEqual(
    (await backup.list()).map(row => row.id),
    [publishedId]
  );
  assert.equal((await backup.inspect(publishedId)).provenance.trusted, true);
});
