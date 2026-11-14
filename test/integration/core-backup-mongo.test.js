const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { ObjectId, Long, Decimal128, Binary } = require("bson");
const backup = require("../../services/backup");
const { confirmationFor } = require("../../services/backupFormat");
const uri = process.env.UI3_BACKUP_MONGO_URI || process.env.MONGO_URI || "";

test(
  "verified backup roundtrip preserves BSON types and invalid data cannot replace live documents",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:(?:27017|37109)\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_core_backup"));
    await mongoose.connection.dropDatabase();
    const artifacts = [];
    const runtimeFile = path.resolve(
      __dirname,
      "../../public/custom",
      "app-nc-restore-" + crypto.randomUUID() + ".bin"
    );
    try {
      await fs.mkdir(path.dirname(runtimeFile), { recursive: true });
      const originalBytes = crypto.randomBytes(65537);
      await fs.writeFile(runtimeFile, originalBytes);
      const collection = mongoose.connection.db.collection("typed_documents");
      const id = new ObjectId();
      const date = new Date("2026-10-04T00:00:00.000Z");
      await collection.insertOne({
        _id: id,
        date,
        long: Long.fromString("9007199254740993"),
        decimal: Decimal128.fromString("123.45"),
        binary: new Binary(Buffer.from([0, 255, 1])),
        text: "Tiếng Việt"
      });
      const snapshot = await backup.create({ pruneAfter: false, reason: "integration-test" });
      artifacts.push(snapshot.id);
      assert.equal((await backup.inspect(snapshot.id)).restorable, true);
      assert.equal(snapshot.database.checksumAlgorithm, "sha256");
      await collection.updateOne({ _id: id }, { $set: { text: "Changed" } });
      await fs.writeFile(runtimeFile, "changed bytes");
      const restored = await backup.restore(snapshot.id, confirmationFor(snapshot.id), { files: true });
      assert.deepEqual(
        await fs.readFile(runtimeFile),
        originalBytes,
        "runtime file content is restored through the bounded extractor"
      );
      assert.equal(
        (await fs.stat(runtimeFile)).mode & 0o777,
        0o644,
        "public files remain readable to the static server"
      );
      artifacts.push(restored.rollbackId);
      const result = await collection.findOne({ _id: id });
      assert.ok(result._id instanceof ObjectId);
      assert.equal(result.date.getTime(), date.getTime());
      assert.equal(result.long.toString(), "9007199254740993");
      assert.equal(result.decimal.toString(), "123.45");
      assert.deepEqual(result.binary.buffer, Buffer.from([0, 255, 1]));
      assert.equal(result.text, "Tiếng Việt");
      await collection.updateOne({ _id: id }, { $set: { text: "Live data" } });
      const file = path.join(backup.BACKUP_ROOT, snapshot.id, "mongodb", "typed_documents.ndjson");
      await fs.writeFile(file, "broken EJSON\n");
      const before = (await backup.list()).map(item => item.id);
      await assert.rejects(
        backup.restore(snapshot.id, confirmationFor(snapshot.id)),
        error => error.code === "BACKUP_NOT_RESTORABLE"
      );
      assert.equal((await collection.findOne({ _id: id })).text, "Live data");
      assert.deepEqual(
        (await backup.list()).map(item => item.id),
        before,
        "invalid input is refused before creating a checkpoint"
      );
    } finally {
      await fs.rm(runtimeFile, { force: true });
      for (const id of artifacts) await backup.remove(id);
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
