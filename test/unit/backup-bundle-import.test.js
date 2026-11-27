"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const root = sync.mkdtempSync(path.join(os.tmpdir(), "backup-bundle-import-"));
process.env.BACKUP_ROOT = root;
const transfer = require("../../services/backupTransfer");
const lock = require("../../services/operationLock");
const backup = require("../../services/backup");
const AppError = require("../../services/appError");
const backupId = "2026-01-01T00-00-00-000Z-123456";

test.afterEach(async () => {
  for (const name of await fs.readdir(root)) await fs.rm(path.join(root, name), { recursive: true, force: true });
});
test.after(() => fs.rm(root, { recursive: true, force: true }));

async function fixture(t) {
  t.mock.method(lock, "run", async (_kind, work) => work({ assert() {} }));
  const source = path.join(root, ".fixture", backupId),
    data = '{"_id":"one","value":1}\n';
  await fs.mkdir(path.join(source, "mongodb"), { recursive: true });
  const manifest = {
    formatVersion: 2,
    encoding: "mongodb-ejson",
    checksumAlgorithm: "sha256",
    collections: [
      {
        name: "items",
        documents: 1,
        bytes: Buffer.byteLength(data),
        sha256: crypto.createHash("sha256").update(data).digest("hex")
      }
    ]
  };
  await fs.writeFile(path.join(source, "backup.json"), JSON.stringify({ id: backupId, database: manifest }));
  await fs.writeFile(path.join(source, "mongodb", "manifest.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(source, "mongodb", "items.ndjson"), data);
  const archive = path.join(root, ".fixture.tar.gz");
  execFileSync("tar", ["-czf", archive, "-C", path.dirname(source), backupId]);
  const bytes = await fs.readFile(archive);
  const upload = await transfer.create(
    {
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex")
    },
    "owner"
  );
  await transfer.append(upload.id, "owner", { offset: 0, data: bytes.toString("base64") });
  return { upload, target: path.join(backup.BACKUP_ROOT, backupId) };
}

test("a bundle import never replaces an incomplete directory or a symlink at its ID", async t => {
  const { upload, target } = await fixture(t);
  await fs.mkdir(target);
  await assert.rejects(transfer.finish(upload.id, "owner"), error => error.i18nKey === "admin.backup_invalid_upload");
  assert.equal((await fs.stat(target)).isDirectory(), true);
  await fs.writeFile(path.join(target, "keep"), "original");
  await assert.rejects(transfer.finish(upload.id, "owner"), error => error.i18nKey === "admin.backup_invalid_upload");
  assert.equal(await fs.readFile(path.join(target, "keep"), "utf8"), "original");
  await fs.rm(target, { recursive: true });
  const outside = path.join(root, ".sentinel");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "keep"), "original");
  await fs.symlink(outside, target);
  await assert.rejects(transfer.finish(upload.id, "owner"), error => error.i18nKey === "admin.backup_invalid_upload");
  assert.equal((await fs.lstat(target)).isSymbolicLink(), true);
  assert.equal(await fs.readFile(path.join(outside, "keep"), "utf8"), "original");
});

test("a duplicate bundle ID must match the full Mongo manifest and content, not only top-level files", async t => {
  const { upload, target } = await fixture(t);
  const first = await transfer.finish(upload.id, "owner");
  assert.equal(first.id, backupId);
  assert.equal(first.duplicate, false);
  const second = await transfer.finish(upload.id, "owner");
  assert.equal(second.id, backupId);
  assert.equal(second.duplicate, true);
  // The embedded manifest still validates the backup, but this other file has changed.
  await fs.writeFile(path.join(target, "mongodb", "manifest.json"), "different");
  assert.equal((await backup.inspect(backupId)).restorable, true);
  await assert.rejects(transfer.finish(upload.id, "owner"), error => error.i18nKey === "admin.backup_invalid_upload");
  assert.equal(await fs.readFile(path.join(target, "mongodb", "manifest.json"), "utf8"), "different");
});

test("a fence lost immediately after bundle publication reports the ID and retry reconciles it", async t => {
  const { upload, target } = await fixture(t);
  let lost = false,
    injected = false;
  const rename = fs.rename.bind(fs);
  t.mock.method(fs, "rename", async (from, to) => {
    await rename(from, to);
    if (!injected && to === target) {
      injected = true;
      lost = true;
    }
  });
  const fence = () => {
    if (lost) throw new AppError(409, "admin.backup_busy");
  };
  await assert.rejects(transfer.finish(upload.id, "owner", { assert: fence }), error => {
    assert.equal(error.i18nKey, "admin.backup_publish_unconfirmed");
    assert.equal(error.publishedBackupId, backupId);
    return true;
  });
  assert.equal((await backup.inspect(backupId)).restorable, true);
  lost = false;
  const retried = await transfer.finish(upload.id, "owner", { assert: fence });
  assert.equal(retried.id, backupId);
  assert.equal(retried.duplicate, true);
});
