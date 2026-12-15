"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const documents = require("../../services/databaseDocuments");
const permissions = require("../../services/permissionEngine");
const { Long, Decimal128, ObjectId } = require("bson");

test("DB6 offers only exact, visible scalar edits and preserves Long and Decimal128 strings", () => {
  const wide = "9223372036854775807";
  const id = Long.fromString(wide);
  const item = documents.row(
    {
      _id: id,
      total: id,
      price: Decimal128.fromString("1200.00001"),
      at: new Date("2026-10-30T00:00:00Z"),
      reference: new ObjectId(),
      published: false,
      password: false,
      count: 3,
      key: "secret",
      value: true,
      description: "test",
      clipped: "a".repeat(2001),
      redacted: "token=fixture",
      nested: { tags: [] }
    },
    "records"
  );
  assert.deepEqual(
    { ...item.cellTypes },
    {
      total: "long",
      price: "decimal128",
      at: "date",
      reference: "objectId",
      published: "boolean",
      count: "number",
      description: "text"
    }
  );
  assert.equal(documents.decodeId(item.id).toString(), wide);
  assert.equal(item.document.total.$numberLong, wide);
  assert.equal(item.document.price.$numberDecimal, "1200.00001");
  assert.equal(item.document.value, "[REDACTED]");
  for (const text of ["9223372036854775808", "-9223372036854775809", "3.5", ""]) {
    assert.throws(() => documents.decodeId(JSON.stringify({ $numberLong: text })));
    assert.throws(() => documents.patchBody({ set: { total: { $numberLong: text } } }));
  }
});

test("DB2 separates permissions for metadata, document read, modification and deletion", () => {
  const api = "/api/admin/core/database-explorer/";
  const grant = (method, route) => permissions.forRequest({ method, originalUrl: api + route });
  assert.equal(grant("GET", "collections"), "database.read");
  assert.equal(grant("GET", "documents"), "database.documents.read");
  assert.equal(grant("GET", "history"), "database.documents.read");
  assert.equal(grant("GET", "recoverable"), "database.documents.read");
  assert.equal(grant("POST", "document/create"), "database.write");
  assert.equal(grant("POST", "document/update"), "database.write");
  assert.equal(grant("POST", "document/restore"), "database.write");
  assert.equal(grant("POST", "document/delete"), "database.delete");
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["database.read"] } }, "database.write"), false);
});

test("DB2 rejects unsafe paths and query-shaped IDs", () => {
  for (const key of ["_id", "password", "meta.token", "constructor", "meta.$gt", "__proto__"]) {
    assert.throws(
      () => documents.patchBody({ set: { [key]: "unsafe" } }),
      error => error.statusCode === 400
    );
  }
  assert.throws(() => documents.patchBody({ set: { a: 1, "a.b": 2 } }));
  assert.throws(() => documents.patchBody({ set: { a: { password: "plain" } } }));
  assert.throws(() => documents.patchBody({ set: {}, unset: [] }));
  assert.throws(() => documents.decodeId('{"$where":"true"}'));
  assert.throws(() => documents.safeCollection("system.users", true));
  assert.throws(() => documents.safeCollection("databasedocumentrevisions", true));
});
