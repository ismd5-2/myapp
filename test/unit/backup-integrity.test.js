const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { EJSON, ObjectId, Long } = require("bson");
const backup = require("../../services/backup");
const { validateManifest, confirmationFor } = require("../../services/backupFormat");
let sequence = 0;

async function fixture(run, data = '{"_id":"one","value":1}\n', metadata = {}) {
  const id = "2099-01-01T00-00-00-" + String(++sequence).padStart(3, "0");
  const dir = path.join(backup.BACKUP_ROOT, id);
  await fs.mkdir(path.join(dir, "mongodb"), { recursive: true });
  const manifest = {
    formatVersion: 2,
    encoding: "mongodb-ejson",
    checksumAlgorithm: "sha256",
    database: "test",
    collections: [
      {
        name: "users",
        documents: 1,
        bytes: Buffer.byteLength(data),
        sha256: crypto.createHash("sha256").update(data).digest("hex"),
        ...metadata
      }
    ]
  };
  await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify({ id, database: manifest }));
  await fs.writeFile(path.join(dir, "mongodb", "users.ndjson"), data);
  try {
    await run({ id, dir, manifest });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test("backup inspection validates complete typed EJSON files including empty collections", async () => {
  const data =
    EJSON.stringify(
      { _id: new ObjectId(), date: new Date(), large: Long.fromString("9007199254740993"), text: "Tiếng Việt" },
      { relaxed: false }
    ) + "\n";
  await fixture(async ({ id }) => {
    const check = await backup.inspect(id);
    assert.equal(check.restorable, true);
    assert.equal(check.checksummed, true);
    assert.equal(check.confirmation, confirmationFor(id));
  }, data);
  await fixture(
    async ({ id }) => {
      assert.equal((await backup.inspect(id)).restorable, true);
    },
    "",
    { documents: 0 }
  );
});

test("missing, malformed, truncated or modified backup data is rejected before checkpoint or DB writes", async () => {
  for (const [mutation, reason] of [
    [file => fs.unlink(file), "missing_data_file"],
    [file => fs.writeFile(file, '{"_id":'), "invalid_data"],
    [file => fs.writeFile(file, ""), "document_count_mismatch"],
    [file => fs.writeFile(file, '{"_id":"one","value":2}\n'), "checksum_mismatch"],
    [file => fs.writeFile(file, '{"_id":"one","value":100}\n'), "data_size_mismatch"],
    [file => fs.writeFile(file, "[]\n"), "invalid_data"]
  ]) {
    await fixture(async ({ id, dir }) => {
      await mutation(path.join(dir, "mongodb", "users.ndjson"));
      const check = await backup.inspect(id);
      assert.equal(check.exists, true);
      assert.equal(check.restorable, false);
      assert.equal(check.reason, reason);
      await assert.rejects(backup.restore(id, confirmationFor(id)), error => error.code === "BACKUP_NOT_RESTORABLE");
    });
  }
});

test("valid legacy v2 backups still require readable files and matching record counts", async () => {
  await fixture(async ({ id, dir, manifest }) => {
    delete manifest.checksumAlgorithm;
    delete manifest.collections[0].sha256;
    delete manifest.collections[0].bytes;
    await fs.writeFile(path.join(dir, "backup.json"), JSON.stringify({ id, database: manifest }));
    assert.equal((await backup.inspect(id)).restorable, true);
    assert.equal((await backup.inspect(id)).checksummed, false);
    await fs.unlink(path.join(dir, "mongodb", "users.ndjson"));
    assert.equal((await backup.inspect(id)).restorable, false);
  });
});

test("manifest rejects duplicate collections and incomplete checksum metadata", () => {
  const manifest = { formatVersion: 2, encoding: "mongodb-ejson", collections: [{ name: "users", documents: 0 }] };
  assert.equal(
    validateManifest({ ...manifest, collections: [...manifest.collections, ...manifest.collections] }).restorable,
    false
  );
  assert.equal(validateManifest({ ...manifest, checksumAlgorithm: "sha256" }).restorable, false);
  assert.equal(validateManifest({ ...manifest, checksumAlgorithm: "unknown", collections: [] }).restorable, false);
});

test("valid BSON-sized documents remain restorable when JSON escaping produces a large line", async () => {
  const data = EJSON.stringify({ _id: "large", text: "\0".repeat(6 * 1024 * 1024) }, { relaxed: false }) + "\n";
  await fixture(async ({ id }) => {
    assert.equal((await backup.inspect(id)).restorable, true);
  }, data);
});
