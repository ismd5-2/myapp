"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const documents = require("../../services/databaseDocuments");
const permissions = require("../../services/permissionEngine");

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
