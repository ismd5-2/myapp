"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("bson");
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
    } finally {
      await connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
