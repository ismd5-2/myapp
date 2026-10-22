"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../../services/permissionEngine");
const governance = require("../../services/databaseGovernance");
const documents = require("../../services/databaseDocuments");

test("DB4 granular grants route read vs request/approve/execute independently", () => {
  const base = "/api/admin/core/database-explorer/governance/";
  const grant = (method, action) => p.forRequest({ method, originalUrl: base + action });
  for (const path of ["overview", "approvals", "audit"]) assert.equal(grant("GET", path), "database.governance.read");
  assert.equal(grant("POST", "request"), "database.governance.request");
  assert.equal(grant("POST", "approve"), "database.governance.approve");
  assert.equal(grant("POST", "reject"), "database.governance.approve");
  assert.equal(grant("POST", "execute"), "database.governance.execute");
  assert.equal(
    p.can({ role: "user", permissions: { admin: ["database.write"] } }, "database.governance.execute"),
    false
  );
  assert.equal(
    p.can({ role: "user", permissions: { admin: ["database.governance.execute"] } }, "database.write"),
    false
  );
  assert.throws(() => documents.safeCollection("databaserestoreapprovals", true));
});
test("DB4 input validation rejects invalid ID, unsafe restore reasons and pagination", () => {
  for (const value of ["short", "x".repeat(241), "password:abc", "token=123", "<script>thing</script>"]) {
    assert.throws(
      () => governance.reason(value),
      e => e.statusCode === 400
    );
  }
  assert.equal(governance.reason("Restore after verified rollback").length, 31);
  for (const input of [{ limit: 0 }, { limit: 100 }, { cursor: -1 }, { cursor: "NaN" }, { cursor: 100001 }]) {
    assert.throws(
      () => governance.page(input),
      e => e.statusCode === 400
    );
  }
  assert.deepEqual(governance.page({}), { limit: 10, cursor: 0 });
});
