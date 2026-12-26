"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId, Decimal128, Double, Long } = require("bson");
const mongoose = require("mongoose");
const documents = require("../../services/databaseDocuments");
const permissions = require("../../services/permissionEngine");
const Revision = require("../../models/DatabaseDocumentRevision");
const Audit = require("../../models/AuditLog");

test("DB2 isolates read, write and delete grants and forbids unsafe document paths", () => {
  const url = "/api/admin/core/database-explorer/";
  const grant = (method, path) => permissions.forRequest({ method, originalUrl: url + path });
  assert.equal(grant("GET", "collections"), "database.read");
  assert.equal(grant("GET", "documents"), "database.documents.read");
  assert.equal(grant("GET", "document"), "database.documents.read");
  assert.equal(grant("GET", "history"), "database.documents.read");
  assert.equal(grant("POST", "document/create"), "database.write");
  assert.equal(grant("POST", "document/update"), "database.write");
  assert.equal(grant("POST", "document/restore"), "database.write");
  assert.equal(grant("POST", "document/delete"), "database.delete");
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["database.read"] } }, "database.write"), false);
  for (const path of ["_id", "password", "secretKey", "metadata.$gt", "__proto__", "profile.token"]) {
    assert.throws(
      () => documents.patchBody({ set: { [path]: "unsafe" } }),
      e => e.statusCode === 400
    );
  }
  assert.throws(() => documents.patchBody({ set: { profile: "a", "profile.a": "b" } }));
  assert.throws(() => documents.patchBody({ set: { a: { password: "secret" } } }));
  assert.throws(() => documents.safeCollection("system.users", true));
  assert.throws(() => documents.safeCollection("databasedocumentrevisions", true));
  assert.throws(() => documents.decodeId('{"$where":"1"}'));
});

const uri = process.env.DB2_TEST_MONGO_URI || "";
test(
  "DB2 MongoDB transactions: view, patch, CAS, backups, restore, delete, audit failure rollback",
  {
    skip: uri ? false : "requires disposable DB2_TEST_MONGO_URI"
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37029\/db2_ci\?/.test(uri)) throw new Error("Refusing non-isolated DB2 Mongo URI");
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    const collection = connection.db.collection("db2_records");
    const actor = new ObjectId();
    const ctx = body => ({ user: { _id: actor }, body, id: "db2-test-request" });
    const scope = { database: connection.db.databaseName, collection: "db2_records" };
    const find = id => collection.findOne({ _id: documents.decodeId(id) });
    try {
      await connection.dropDatabase();
      await collection.insertOne({
        _id: new ObjectId(),
        name: "Before",
        token: "hidden-value",
        nested: { keep: true }
      });
      const first = (await documents.list({ ...scope, limit: "1" }, connection)).items[0];
      assert.equal(first.document.token, "[REDACTED]");
      assert.doesNotMatch(JSON.stringify(first.document), /hidden-value/);
      assert.equal(first.editable, true);
      assert.equal((await documents.one({ ...scope, id: first.id }, connection)).document.nested.keep, true);
      const updated = await documents.mutate(
        ctx({
          ...scope,
          id: first.id,
          revision: first.revision,
          set: { name: "After" },
          unset: ["nested.keep"]
        }),
        "update",
        connection
      );
      assert.equal((await find(first.id)).name, "After");
      assert.equal((await find(first.id)).token, "hidden-value");
      assert.deepEqual((await find(first.id)).nested, {});
      assert.notEqual(updated.revision, first.revision);
      await assert.rejects(
        documents.mutate(
          ctx({
            ...scope,
            id: first.id,
            revision: first.revision,
            set: { name: "Stale" }
          }),
          "update",
          connection
        ),
        e => e.statusCode === 409
      );
      assert.equal((await find(first.id)).name, "After");
      const history = (await documents.history({ ...scope, id: first.id }, connection)).items;
      assert.equal(history.length, 1);
      assert.equal(history[0].operation, "update");
      assert.equal((await Revision.findById(history[0]._id)).before.token, "hidden-value");
      const restored = await documents.mutate(
        ctx({
          ...scope,
          id: first.id,
          revision: updated.revision,
          backupId: String(history[0]._id)
        }),
        "restore",
        connection
      );
      assert.equal((await find(first.id)).name, "Before");
      assert.equal((await find(first.id)).nested.keep, true);
      assert.notEqual(restored.revision, updated.revision);

      const created = await documents.mutate(ctx({ ...scope, document: { name: "Temporary" } }), "create", connection);
      assert.equal((await find(created.id)).name, "Temporary");
      const deleted = await documents.mutate(
        ctx({
          ...scope,
          id: created.id,
          revision: created.revision
        }),
        "delete",
        connection
      );
      assert.equal(await find(created.id), null);
      const deletedRows = await documents.recoverable(scope, connection);
      assert.ok(deletedRows.items.some(item => item.documentId === created.id));
      const recovered = await documents.mutate(
        ctx({
          ...scope,
          id: created.id,
          revision: null,
          backupId: deleted.backupId
        }),
        "restore",
        connection
      );
      assert.equal((await find(recovered.id)).name, "Temporary");

      const beforeBackups = await Revision.countDocuments();
      const originalAuditCreate = Audit.create;
      Audit.create = async () => {
        throw new Error("forced audit failure");
      };
      try {
        await assert.rejects(
          documents.mutate(
            ctx({
              ...scope,
              id: created.id,
              revision: recovered.revision,
              set: { name: "Must rollback" }
            }),
            "update",
            connection
          ),
          /forced audit failure/
        );
      } finally {
        Audit.create = originalAuditCreate;
      }
      assert.equal((await find(created.id)).name, "Temporary");
      assert.equal(await Revision.countDocuments(), beforeBackups);
      assert.equal(await Audit.countDocuments({ resource: "database" }), 5);
      for (const key of [0, "0", "", 12, { $oid: String(new ObjectId()) }]) {
        const body = { ...scope, document: { _id: key, name: "Original" } };
        const result = await documents.mutate(ctx(body), "create", connection);
        assert.equal(result.id, JSON.stringify(key));
        assert.equal((await find(result.id)).name, "Original");
        assert.equal((await Revision.findById(result.backupId)).documentId, result.id);
        assert.ok(await Audit.exists({ "metadata.backupId": result.backupId, "metadata.documentId": result.id }));
        await assert.rejects(documents.mutate(ctx(body), "create", connection), { statusCode: 409 });
        const modified = await documents.mutate(
          ctx({ ...scope, ...result, set: { name: "Edited" } }),
          "update",
          connection
        );
        const removed = await documents.mutate(ctx({ ...scope, ...modified }), "delete", connection);
        const back = await documents.mutate(
          ctx({ ...scope, id: result.id, revision: null, backupId: removed.backupId }),
          "restore",
          connection
        );
        assert.equal(back.id, result.id);
        assert.equal((await find(back.id)).name, "Edited");
      }
      for (const key of [null, false, { a: 1 }])
        await assert.rejects(
          documents.mutate(ctx({ ...scope, document: { _id: key, name: "Unsupported" } }), "create", connection),
          { statusCode: 400 }
        );
      const wide = "9007199254740993";
      const exactId = Long.fromString(wide);
      await collection.insertOne({
        _id: exactId,
        small: Long.fromNumber(42),
        large: exactId,
        integer: 123,
        real: new Double(6),
        price: Decimal128.fromString("1234.500"),
        owner: actor,
        at: new Date(),
        token: "kept"
      });
      const id = JSON.stringify({ $numberLong: wide });
      const edit = async (cell, value) => {
        const current = await documents.one({ ...scope, id }, connection);
        return documents.mutate(
          ctx({ ...scope, id, revision: current.revision, cell, set: { [cell]: value } }),
          "update",
          connection
        );
      };
      const next = new ObjectId();
      await edit("owner", { $oid: next.toHexString() });
      await edit("at", { $date: "2026-01-02T00:00:00.000Z" });
      await edit("small", 43);
      await edit("large", { $numberLong: "9007199254740995" });
      await edit("real", 7);
      await edit("price", { $numberDecimal: "9876.000" });
      await assert.rejects(edit("integer", 2147483648), { statusCode: 400 });
      await assert.rejects(edit("integer", 0.001), { statusCode: 400 });
      await assert.rejects(edit("owner", "plain"), { statusCode: 400 });
      const exact = await collection.findOne({ _id: exactId }, { promoteValues: false });
      assert.equal(exact.small._bsontype, "Long");
      assert.equal(exact.small.toString(), "43");
      assert.equal(exact.large.toString(), "9007199254740995");
      assert.equal(exact.real._bsontype, "Double");
      assert.equal(exact.real.valueOf(), 7);
      assert.equal(exact.integer._bsontype, "Int32");
      assert.equal(exact.price.toString(), "9876.000");
      assert.ok(exact.owner.equals(next));
      assert.equal(exact.at.toISOString(), "2026-01-02T00:00:00.000Z");
      assert.equal(exact.token, "kept");
      const record = await documents.mutate(
        ctx({ ...scope, document: { serial: { $numberLong: wide }, value: 42 } }),
        "create",
        connection
      );
      const original = await documents.one({ ...scope, id: record.id }, connection);
      assert.equal(original.document.serial.$numberLong, wide);
      assert.equal(original.revision, record.revision);
      const nested = await documents.mutate(
        ctx({
          ...scope,
          id: record.id,
          revision: record.revision,
          set: { parts: [{ serial: { $numberLong: wide } }] }
        }),
        "update",
        connection
      );
      const raw = await collection.findOne({ _id: documents.decodeId(record.id) }, { promoteValues: false });
      assert.equal(raw.parts[0].serial.toString(), wide);
      assert.equal(raw.parts[0].serial._bsontype, "Long");
      await collection.updateOne({ _id: raw._id }, { $set: { value: Long.fromNumber(42) } });
      await assert.rejects(
        documents.mutate(
          ctx({ ...scope, id: record.id, revision: nested.revision, set: { value: 43 } }),
          "update",
          connection
        ),
        { statusCode: 409 }
      );
      assert.throws(() => documents.patchBody({ set: { parts: [{ $numberLong: "9223372036854775808" }] } }), {
        statusCode: 400
      });
      const clear = require("../../services/databaseCollectionClear");
      const clearCol = connection.db.collection("review_clear");
      await clearCol.insertOne({ _id: 1, v: 1 });
      const req = {
        user: { _id: actor, role: "admin" },
        authSessionId: String(new ObjectId()),
        query: { ...scope, collection: "review_clear" }
      };
      process.env.JWT_SECRET ||= require("node:crypto").randomBytes(32).toString("hex");
      const fs = require("node:fs/promises");
      const path = require("node:path");
      const backupRoot = await fs.mkdtemp(path.join(require("node:os").tmpdir(), "review-clear-"));
      try {
        for (const next of [
          { _id: 2, v: 1 },
          { _id: 2, v: 2 }
        ]) {
          const review = await clear.preview(req, connection);
          req.body = {
            ...req.query,
            confirmCollection: "review_clear",
            expectedCount: 1,
            backup: true,
            receipt: review.receipt
          };
          await clearCol.deleteMany({});
          await clearCol.insertOne(next);
          await assert.rejects(clear.execute(req, connection, { backupRoot }), { statusCode: 409 });
          assert.deepEqual(await clearCol.findOne({}), next);
        }
        req.body.receipt = (await clear.preview(req, connection)).receipt;
        assert.equal((await clear.execute(req, connection, { backupRoot })).deletedCount, 1);
      } finally {
        await fs.rm(backupRoot, { recursive: true, force: true });
      }
    } finally {
      await connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
