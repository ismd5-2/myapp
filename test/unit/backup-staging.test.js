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

async function sourceFixture() {
  const source = path.join(root, ".source-fixture");
  const archive = path.join(root, ".fixture.tar.gz");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "package.json"), JSON.stringify({ version: "1.2.3" }));
  execFileSync("tar", ["-czf", archive, "-C", source, "."]);
  return archive;
}

function captureFixture(t, { assertFence = () => {}, available = async () => 512 * 1024 ** 2 } = {}) {
  t.mock.method(operationLock, "run", async (_kind, work) => work({ assert: assertFence }));
  for (const service of ["writeGate", "cron", "emailOutbox", "backgroundWrites"])
    t.mock.method(require("../../services/" + service), "drain", async () => {});
  t.mock.method(require("../../services/backupOffsite"), "settings", () => ({ enabled: false }));
  t.mock.method(policy, "available", available);
  const old = mongoose.connection.db;
  mongoose.connection.db = {
    listCollections: () => ({ toArray: async () => [{ name: "testrecords", options: {} }] }),
    collection: () => ({
      indexes: async () => [{ v: 2, key: { _id: 1 }, name: "_id_" }],
      find: () =>
        (async function* () {
          yield { _id: "one", value: "test" };
        })()
    })
  };
  t.after(() => {
    mongoose.connection.db = old;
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
    await backup.archiveUnlocked(item.id);
    assert.notEqual((await fs.stat(first.path)).ino, oldInode, "open downloads must retain their old inode");
    assert.deepEqual(await reader.readFile(), original);
  } finally {
    await reader.close();
  }
  const replacement = await fs.readFile(first.path);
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
