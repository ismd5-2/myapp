const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { gzipSync } = require("node:zlib");
const mongoose = require("mongoose");
const { ObjectId, Long } = require("bson");
const backup = require("../../services/backup");
const control = require("../../services/backupControl");
const transfer = require("../../services/backupTransfer");
const verifier = require("../../services/backupVerification");
const { confirmationFor } = require("../../services/backupFormat");
test(
  "Mongo7 complete backup/download/upload/verify/restore preserves indexes, BSON and rejects corrupt/replayed ownership",
  {
    skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable MongoDB",
    timeout: 300000
  },
  async () => {
    assert.match(process.env.UI3_BACKUP_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37109\/app_ci$/);
    assert.ok(process.env.BACKUP_ENCRYPTION_KEY, "test key required");
    await mongoose.connect(process.env.UI3_BACKUP_MONGO_URI, { dbName: "app_ci_sl_roundtrip" });
    const ids = [];
    let upload;
    try {
      await mongoose.connection.dropDatabase();
      const collection = mongoose.connection.db.collection("slrecords");
      await collection.createIndex({ email: 1 }, { unique: true, name: "email_unique" });
      await collection.createIndex(
        { flag: 1 },
        { name: "partial_date", partialFilterExpression: { createdAt: { $gte: new Date("2020-01-01T00:00:00.000Z") } } }
      );
      const id = new ObjectId();
      await collection.insertOne({
        _id: id,
        email: "original@example.invalid",
        count: Long.fromString("9007199254740993")
      });
      // A truncated imported source must never become a signed inventory item.
      await fs.mkdir(backup.BACKUP_ROOT, { recursive: true });
      const before = (await backup.list()).map(item => item.id);
      const stagesBefore = (await fs.readdir(backup.BACKUP_ROOT)).filter(name => name.startsWith(".capture-"));
      const orphan = path.join(backup.BACKUP_ROOT, ".capture-" + crypto.randomUUID());
      const incomplete = path.join(backup.BACKUP_ROOT, ".incomplete-" + crypto.randomUUID() + ".gz");
      const compressed = gzipSync(Buffer.from("synthetic source"));
      try {
        await fs.mkdir(orphan);
        await fs.writeFile(path.join(orphan, "partial"), "orphaned capture");
        await fs.writeFile(incomplete, compressed.subarray(0, compressed.length - 8));
        await assert.rejects(backup.create({ pruneAfter: false, sourceArchive: incomplete }), { code: "Z_BUF_ERROR" });
        assert.deepEqual(
          (await backup.list()).map(item => item.id),
          before
        );
        await assert.rejects(fs.stat(orphan), { code: "ENOENT" });
        assert.deepEqual(
          (await fs.readdir(backup.BACKUP_ROOT)).filter(
            name => name.startsWith(".capture-") && !stagesBefore.includes(name)
          ),
          [],
          "the failed capture leaves no new stage"
        );
      } finally {
        await fs.rm(orphan, { recursive: true, force: true });
        await fs.rm(incomplete, { force: true });
      }
      const created = await backup.create({ pruneAfter: false, reason: "before-aws-source-release" });
      ids.push(created.id);
      for (const value of Object.values(created.timings)) assert.ok(Number.isSafeInteger(value) && value >= 0);
      const progress = await mongoose.connection.db
        .collection("taskcentersettings")
        .findOne({ _id: "release-capture" });
      assert.equal(progress.stage, "verify");
      assert.equal(progress.bytes, created.source.bytes + created.files.bytes);
      assert.equal(created.database.collections.find(item => item.name === "slrecords").indexes.length, 3);
      assert.equal((await backup.inspect(created.id)).provenance.trusted, true);
      const archive = await backup.archive(created.id);
      const sha256 = await backup.checksumFile(archive.path);
      upload = await transfer.create({ bytes: (await fs.stat(archive.path)).size, sha256 }, "owner");
      await assert.rejects(
        transfer.status(upload.id, "outsider"),
        error => error.status === 403 || error.statusCode === 403
      );
      const handle = await fs.open(archive.path, "r");
      let offset = 0;
      try {
        while (true) {
          const chunk = Buffer.alloc(transfer.CHUNK);
          const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset);
          if (!bytesRead) break;
          const data = chunk.subarray(0, bytesRead).toString("base64");
          const result = await transfer.append(upload.id, "owner", { offset, data });
          assert.equal(result.offset, offset + bytesRead);
          if (offset === 0) {
            assert.equal((await transfer.append(upload.id, "owner", { offset, data })).offset, result.offset);
            await assert.rejects(
              transfer.append(upload.id, "owner", { offset, data: Buffer.from("wrong").toString("base64") })
            );
          }
          offset += bytesRead;
        }
      } finally {
        await handle.close();
      }
      assert.equal((await transfer.finish(upload.id, "owner")).duplicate, true);
      // Remove only the test snapshot. The uploaded payload is independent of the downloaded archive.
      await backup.remove(created.id);
      const imported = await transfer.finish(upload.id, "owner");
      assert.equal(imported.id, created.id);
      assert.equal(imported.duplicate, false);
      assert.equal(
        (await control.plan(created.id, "full")).allowed,
        false,
        "fresh imports require isolated verification"
      );
      const result = await verifier.verify(created.id);
      assert.equal(result.success, true);
      assert.ok(await control.verification(created.id));
      const plan = await control.plan(created.id, "full");
      assert.equal(plan.allowed, true, JSON.stringify(plan.blockers));
      await collection.dropIndex("email_unique");
      await collection.updateOne({ _id: id }, { $set: { email: "changed@example.invalid" } });
      const restored = await backup.restore(created.id, confirmationFor(created.id));
      ids.push(restored.rollbackId);
      assert.equal((await collection.findOne({ _id: id })).email, "original@example.invalid");
      assert.equal((await collection.findOne({ _id: id })).count.toString(), "9007199254740993");
      assert.equal((await collection.indexes()).find(index => index.name === "email_unique").unique, true);
      await assert.rejects(collection.insertOne({ email: "original@example.invalid" }), error => error.code === 11000);
      await control.atomic(path.join(control.root(), "jobs", "a".repeat(32) + ".json"), {
        status: "applying",
        backupId: created.id,
        rollbackId: restored.rollbackId,
        createdAt: new Date().toISOString()
      });
      assert.equal(await backup.remove(created.id), false, "active recovery point cannot be deleted");
      await fs.rm(path.join(control.root(), "jobs", "a".repeat(32) + ".json"));
      const data = path.join(backup.BACKUP_ROOT, created.id, "mongodb/slrecords.ndjson");
      await fs.appendFile(data, "{}\n");
      assert.equal(await control.verification(created.id), null, "changed bytes invalidate prior evidence");
      await assert.rejects(
        backup.restore(created.id, confirmationFor(created.id)),
        error => error.code === "BACKUP_NOT_RESTORABLE"
      );
    } finally {
      if (upload) await transfer.remove(upload.id, "owner").catch(() => {});
      for (const id of ids) await backup.remove(id);
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
