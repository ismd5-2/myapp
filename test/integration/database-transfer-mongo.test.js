"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { Double, Long, ObjectId, EJSON } = require("bson");
const transfer = require("../../services/databaseTransfer");
const clear = require("../../services/databaseCollectionClear");
const Preview = require("../../models/DatabaseTransferPreview");
const Audit = require("../../models/AuditLog");
const policy = require("../../services/adminEditorPolicy");
const uri = process.env.DATABASE_TRANSFER_TEST_MONGO_URI;
test(
  "database transfer real replica-set: projection, new collections, conflicts, atomic rollback, owner/digest/expiry, concurrent replay",
  { skip: !uri && "requires disposable DATABASE_TRANSFER_TEST_MONGO_URI", timeout: 90000 },
  async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37186\/database_transfer_ci\?/);
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    const c = mongoose.connection,
      db = c.db,
      actor = new ObjectId(),
      user = { _id: actor, role: "admin" };
    const request = body => ({ user, body });
    const body = (name, rows, fields = null) => ({
      database: db.databaseName,
      bundle: {
        format: transfer.FORMAT,
        collections: [{ name, documents: EJSON.serialize(rows, { relaxed: false }) }]
      },
      selection: { [name]: fields }
    });
    const run = callback => policy.run(user, callback);
    try {
      await c.dropDatabase();
      await Preview.init();
      await Audit.createCollection();
      await db.collection("source").insertOne({
        _id: new ObjectId(),
        name: "<img src=x onerror=alert(1)>",
        secret: "omit",
        at: new Date("2026-01-01"),
        amount: new Double(7),
        sequence: Long.fromNumber(7)
      });
      const exported = await transfer.exportBundle(
        request({ database: db.databaseName, selection: { source: ["name", "at"] } })
      );
      assert.equal(exported.collections[0].documents.length, 1);
      assert.equal("secret" in exported.collections[0].documents[0], false);
      assert.equal("_id" in exported.collections[0].documents[0], false);
      await db.createCollection("empty_records");
      const full = await transfer.exportBundle(
        request({ database: db.databaseName, selection: { source: null, empty_records: null } })
      );
      assert.equal(full.collections.length, 2);
      assert.equal(full.collections[1].documents.length, 0);
      assert.equal(full.collections[0].documents[0].secret, "omit");
      assert.ok(full.collections[0].documents[0]._id.$oid);
      assert.deepEqual(full.collections[0].documents[0].amount, { $numberDouble: "7.0" });
      assert.deepEqual(full.collections[0].documents[0].sequence, { $numberLong: "7" });
      const source = await db.collection("source").findOne();
      const data = body("imported", [source], ["name", "at"]);
      const p = await run(() => transfer.preview(request(data)));
      assert.equal(p.conflicts, 0);
      const apply = { ...data, previewId: p.id, confirmDatabase: db.databaseName };
      const wrong = { user: { _id: new ObjectId(), role: "admin" }, body: apply };
      await assert.rejects(
        run(() => transfer.apply(wrong)),
        e => e.statusCode === 409
      );
      await assert.rejects(
        run(() => transfer.apply(request({ ...apply, selection: { imported: ["name"] } }))),
        e => e.statusCode === 409
      );
      const results = await run(() => Promise.all([transfer.apply(request(apply)), transfer.apply(request(apply))]));
      assert.deepEqual(results[0], results[1]);
      assert.equal(await db.collection("imported").countDocuments(), 1);
      const imported = await db.collection("imported").findOne();
      assert.ok(imported.at instanceof Date);
      assert.equal("secret" in imported, false);
      assert.equal(await Audit.countDocuments({ action: "database.import" }), 1);

      const exact = request({
        database: db.databaseName,
        bundle: {
          ...full,
          collections: [
            { ...full.collections[0], name: "typed_destination" },
            { ...full.collections[1], name: "empty_destination" }
          ]
        },
        selection: { typed_destination: null, empty_destination: null }
      });
      const exactPreview = await run(() => transfer.preview(exact));
      const exactResult = await run(() =>
        transfer.apply(
          request({
            ...exact.body,
            previewId: exactPreview.id,
            confirmDatabase: db.databaseName
          })
        )
      );
      assert.equal(exactResult.collections, 2);
      const importedTypes = await db.collection("typed_destination").findOne({}, { promoteValues: false });
      assert.ok(importedTypes.amount instanceof Double);
      assert.ok(importedTypes.sequence instanceof Long);
      assert.equal(await db.listCollections({ name: "empty_destination" }).hasNext(), true);
      // An unavailable audit store must not leave an actionable import preview.
      const untracked = body("audit_preview_rejected", [{ code: "untracked" }]);
      const beforePreviews = await Preview.countDocuments();
      const auditService = require("../../services/audit");
      const originalAuditRecord = auditService.record;
      auditService.record = async () => null;
      try {
        await assert.rejects(
          run(() => transfer.preview(request(untracked))),
          error => error.statusCode === 503
        );
      } finally {
        auditService.record = originalAuditRecord;
      }
      assert.equal(await Preview.countDocuments(), beforePreviews);
      assert.equal(await db.collection("audit_preview_rejected").countDocuments(), 0);
      const conflict = body("source", [source]);
      assert.equal((await run(() => transfer.preview(request(conflict)))).conflicts, 1);
      await db.collection("unique_records").createIndex({ code: 1 }, { unique: true });
      await db.collection("unique_records").insertOne({ code: "existing" });
      const multi = body("atomic_new", [{ code: "new" }]);
      multi.bundle.collections.push({ name: "unique_records", documents: [{ code: "existing" }] });
      multi.selection.unique_records = null;
      const mp = await run(() => transfer.preview(request(multi)));
      const attempt = { ...multi, previewId: mp.id, confirmDatabase: db.databaseName };
      assert.equal(mp.conflicts, 0, "other unique indexes are checked transactionally on apply");
      await assert.rejects(
        run(() => transfer.apply(request(attempt))),
        e => e.statusCode === 409
      );
      assert.equal(await db.collection("atomic_new").countDocuments(), 0);
      assert.equal((await Preview.findById(mp.id)).result, null);
      const clean = body("audit_rollback", [{ code: "audit" }]);
      const cp = await run(() => transfer.preview(request(clean)));
      const old = Audit.create;
      Audit.create = async () => {
        throw new Error("audit unavailable");
      };
      try {
        await assert.rejects(
          run(() => transfer.apply(request({ ...clean, previewId: cp.id, confirmDatabase: db.databaseName }))),
          /audit unavailable/
        );
      } finally {
        Audit.create = old;
      }
      assert.equal(await db.collection("audit_rollback").countDocuments(), 0);
      await Preview.updateOne({ _id: cp.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      await assert.rejects(
        run(() => transfer.apply(request({ ...clean, previewId: cp.id, confirmDatabase: db.databaseName }))),
        e => e.statusCode === 409
      );
      await assert.rejects(
        transfer.exportBundle(request({ database: "admin", selection: { source: null } })),
        e => e.statusCode === 403
      );

      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "database-clear-regression-"));
      const custom = db.collection("mutable_clear_records");
      const clearRequest = request({
        database: db.databaseName,
        collection: custom.collectionName,
        confirmCollection: custom.collectionName,
        expectedCount: 1,
        backup: true
      });
      await custom.insertOne({ _id: "mutable", label: "archived", sequence: Long.fromNumber(7) });
      clearRequest.authSessionId = String(new ObjectId());
      clearRequest.query = { database: db.databaseName, collection: custom.collectionName };
      clearRequest.body.receipt = (await clear.preview(clearRequest, c)).receipt;
      const originalAuditUpdate = Audit.updateOne;
      Audit.updateOne = async function (filter, update, options) {
        const recorded = await originalAuditUpdate.call(this, filter, update, options);
        if (update.$set?.metadata?.status === "backup_ready") {
          await custom.updateOne({ _id: "mutable" }, { $set: { label: "newer revision" } });
        }
        return recorded;
      };
      try {
        await assert.rejects(clear.execute(clearRequest, c, { backupRoot: directory }), { statusCode: 409 });
        assert.equal((await custom.findOne()).label, "newer revision");
        const failed = await Audit.findOne({ action: "database.collection_clear" }).lean();
        assert.equal(failed.metadata.deletedCount, 0);
        assert.equal(failed.metadata.status, "failed");
        assert.match(failed.metadata.sha256, /^[a-f0-9]{64}$/);
        assert.equal((await fs.readdir(directory)).length, 1);
      } finally {
        Audit.updateOne = originalAuditUpdate;
        await fs.rm(directory, { recursive: true, force: true });
      }
    } finally {
      await c.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
