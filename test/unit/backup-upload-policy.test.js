const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const config = require("../../services/config");
const policy = require("../../services/backupUploadPolicy");
const transfer = require("../../services/backupTransfer");
const backup = require("../../services/backup");
const lock = require("../../services/operationLock");
test("upload policy accepts sizes above 4 GiB, honors explicit ceilings and protects available disk", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nc-large-boundary-"));
  const previous = backup.BACKUP_ROOT;
  const settings = {};
  let available = 20 * 1024 ** 3;
  backup.BACKUP_ROOT = root;
  t.mock.method(config, "get", (key, fallback) => settings[key] ?? fallback);
  t.mock.method(lock, "run", async (kind, work) => work({ assert() {} }));
  t.mock.method(fs, "statfs", async () => ({ bavail: available, bsize: 1 }));
  try {
    assert.equal(policy.policy().maxUploadBytes, 0);
    const uploaded = await transfer.create({ bytes: 4 * 1024 ** 3 + 1, sha256: "a".repeat(64) }, "fixture");
    assert.equal(uploaded.bytes, 4 * 1024 ** 3 + 1);
    settings.backup_upload_max_bytes = 4 * 1024 ** 3;
    await assert.rejects(transfer.create({ bytes: 4 * 1024 ** 3 + 1, sha256: "b".repeat(64) }, "fixture"));
    settings.backup_upload_max_bytes = 0;
    available = 64;
    await assert.rejects(
      transfer.append(uploaded.id, "fixture", { offset: 0, data: Buffer.from("test").toString("base64") }),
      { statusCode: 409 }
    );
    assert.equal((await transfer.status(uploaded.id, "fixture")).offset, 0);
  } finally {
    backup.BACKUP_ROOT = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("active large uploads use idle expiry plus an independent maximum lifetime", () => {
  const now = Date.now();
  assert.equal(policy.expired({ createdAt: new Date(now - 2 * 86400000), lastActivityAt: new Date(now) }), false);
  assert.equal(policy.expired({ createdAt: new Date(now - 8 * 86400000), lastActivityAt: new Date(now) }), true);
  assert.equal(policy.expired({ createdAt: new Date(now - 2 * 86400000) }), true);
});
test("GNU tar large positive sizes retain precision and unsafe signed or oversized fields fail", () => {
  const field = Buffer.alloc(12);
  let size = 9n * 1024n ** 3n;
  for (let i = 11; i >= 0; i--) {
    field[i] = Number(size & 255n);
    size >>= 8n;
  }
  field[0] |= 0x80;
  assert.equal(transfer.tarNumber(field), 9 * 1024 ** 3);
  assert.throws(() => transfer.tarNumber(Buffer.alloc(12, 255)));
  const unsafe = Buffer.alloc(12, 127);
  unsafe[0] = 0x80;
  assert.throws(() => transfer.tarNumber(unsafe));
});
