"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId, EJSON, Decimal128 } = require("bson");
const transfer = require("../../services/databaseTransfer");
const permissions = require("../../services/permissionEngine");
const policy = require("../../services/adminEditorPolicy");
const body = (documents, fields = null) => ({
  database: "appdb",
  bundle: { format: transfer.FORMAT, collections: [{ name: "records", documents }] },
  selection: { records: fields }
});
test("database transfer permissions are independent from metadata, document writes and generic transfer", async () => {
  for (const [action, grant] of [
    ["catalog", "export"],
    ["export", "export"],
    ["preview", "import"],
    ["apply", "import"]
  ]) {
    assert.equal(
      permissions.forRequest({ method: "POST", originalUrl: "/api/admin/core/database-explorer/transfer/" + action }),
      "database." + grant
    );
  }
  for (const grant of ["database.read", "database.documents.read", "database.write", "transfer.write"]) {
    const req = { user: { role: "user", permissions: { admin: [grant] } }, body: {} };
    await assert.rejects(transfer.preview(req), error => error.statusCode === 403);
    await assert.rejects(transfer.exportBundle(req), error => error.statusCode === 403);
  }
});
test("field projection preserves exact selected fields and canonical BSON types", () => {
  const oid = new ObjectId();
  const data = body(
    [
      EJSON.serialize(
        {
          _id: oid,
          name: "Example",
          password: "not-selected",
          amount: Decimal128.fromString("1.20"),
          createdAt: new Date("2026-01-01")
        },
        { relaxed: false }
      )
    ],
    ["_id", "amount", "createdAt"]
  );
  const result = transfer.plan(data);
  assert.deepEqual(Object.keys(result.collections[0].documents[0]), ["_id", "amount", "createdAt"]);
  assert.equal(result.collections[0].documents[0]._id.toString(), oid.toString());
  assert.equal(result.collections[0].documents[0].amount.toString(), "1.20");
  assert.ok(result.collections[0].documents[0].createdAt instanceof Date);
  const changed = structuredClone(data);
  changed.selection.records = ["name"];
  assert.notEqual(transfer.plan(changed).digest, result.digest);
  changed.database = "otherdb";
  assert.notEqual(transfer.plan(changed).digest, transfer.plan(data).digest);
});
test("malformed selections, unsafe names, operator objects, system scope and oversized batches fail closed", () => {
  for (const fields of [[], ["name", "name"], ["__proto__"], ["a.b"], ["$where"], {}, undefined]) {
    const input = body([{ name: "x" }], fields);
    if (fields === undefined) input.selection = { records: undefined };
    assert.throws(() => transfer.plan(input));
  }
  for (const raw of [
    null,
    [],
    1,
    { $where: "true" },
    { value: JSON.parse('{"__proto__":{"admin":true}}') },
    { value: { _bsontype: "ObjectId", $where: "true" } }
  ])
    assert.throws(() => transfer.plan(body([raw])));
  assert.throws(() => transfer.plan({ ...body([{ name: "x" }]), database: "admin" }));
  const duplicate = body([{ name: "x" }]);
  duplicate.bundle.collections.push(duplicate.bundle.collections[0]);
  assert.throws(() => transfer.plan(duplicate));
  const unknown = body([{ name: "x" }]);
  unknown.selection.extra = null;
  assert.throws(() => transfer.plan(unknown));
  assert.throws(() => transfer.plan(body(Array.from({ length: transfer.MAX_DOCUMENTS + 1 }, () => ({ name: "x" })))));
  assert.throws(() => transfer.plan(body([{ value: "x".repeat(transfer.MAX_BYTES) }])));
});
test("delegated import retains protected-collection rules; full Admin retains explicit DB2 scope", () => {
  const data = body([{ name: "x" }]);
  data.bundle.collections[0].name = "users";
  data.selection = { users: null };
  assert.throws(
    () => transfer.plan(data),
    error => error.statusCode === 403
  );
  assert.equal(policy.run({ role: "admin" }, () => transfer.plan(data)).count, 1);
});

test("unselected protected collections and fields cannot block a permitted selective import", () => {
  const data = body([{ name: "selected", ignored: { $where: "not a query" } }], ["name"]);
  data.bundle.collections.push({ name: "users", documents: [{ passwordHash: "excluded" }] });
  assert.equal(transfer.plan(data).count, 1);
  assert.deepEqual(transfer.plan(data).collections[0].documents[0], { name: "selected" });
  data.selection.users = null;
  assert.throws(
    () => transfer.plan(data),
    error => error.statusCode === 403
  );
});
