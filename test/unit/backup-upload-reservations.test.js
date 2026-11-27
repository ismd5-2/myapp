"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = sync.mkdtempSync(path.join(os.tmpdir(), "backup-reservations-"));
process.env.BACKUP_ROOT = root;
const backup = require("../../services/backup");
const transfer = require("../../services/backupTransfer");
const control = require("../../services/backupControl");
const lock = require("../../services/operationLock");
const policy = require("../../services/backupUploadPolicy");
const AppError = require("../../services/appError");

test.afterEach(async () => {
  for (const entry of await fs.readdir(root)) await fs.rm(path.join(root, entry), { recursive: true, force: true });
});
test.after(() => fs.rm(root, { recursive: true, force: true }));

async function upload(id, bytes, received) {
  const directory = path.join(control.root(), "uploads", id);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(
    path.join(directory, "upload.json"),
    JSON.stringify({
      id,
      actor: "owner",
      bytes,
      sha256: "a".repeat(64),
      scheme: "sha256",
      kind: "bundle",
      createdAt: new Date().toISOString()
    })
  );
  await fs.writeFile(path.join(directory, "payload"), Buffer.alloc(received));
}

test("appending a chunk preserves every active session's remaining reservation", async t => {
  const first = "a".repeat(32),
    second = "b".repeat(32);
  await upload(first, 100, 20);
  await upload(second, 200, 40);
  t.mock.method(lock, "run", async (_kind, work) => work({ assert() {} }));
  let required;
  t.mock.method(policy, "requireSpace", async (directory, bytes) => {
    assert.equal(directory, backup.BACKUP_ROOT);
    required = bytes;
    if (bytes > 239) throw new AppError(409, "admin.backup_capacity");
  });
  const chunk = Buffer.alloc(10, 1).toString("base64");
  assert.equal(await transfer.reservedBytes(), 240);
  await assert.rejects(
    transfer.append(first, "owner", { offset: 20, data: chunk }),
    e => e.i18nKey === "admin.backup_capacity"
  );
  assert.equal(required, 240);
  assert.equal((await transfer.status(first, "owner")).offset, 20);
  policy.requireSpace.mock.mockImplementation(async (_directory, bytes) => (required = bytes));
  await transfer.append(first, "owner", { offset: 20, data: chunk });
  assert.equal(required, 240);
  assert.equal((await transfer.status(first, "owner")).offset, 30);
  assert.equal(await transfer.reservedBytes(), 230);
});

test("reservation arithmetic fails closed for malformed or overflowing session metadata", async () => {
  const first = "c".repeat(32),
    second = "d".repeat(32);
  await upload(first, Number.MAX_SAFE_INTEGER, 0);
  await upload(second, Number.MAX_SAFE_INTEGER, 0);
  await assert.rejects(transfer.reservedBytes(), e => e.i18nKey === "admin.backup_capacity");
  const meta = path.join(control.root(), "uploads", first, "upload.json");
  const item = JSON.parse(await fs.readFile(meta, "utf8"));
  item.bytes = "not-a-number";
  await fs.writeFile(meta, JSON.stringify(item));
  await assert.rejects(transfer.reservedBytes(), e => e.i18nKey === "admin.backup_capacity");
});
