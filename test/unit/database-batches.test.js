"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("bson");
const permissions = require("../../services/permissionEngine");
const docs = require("../../services/databaseDocuments");
const batch = require("../../services/databaseBatches");
const jobs = require("../../services/databaseJobs");
const Job = require("../../models/DatabaseJob");
const coverage = require("../../services/tasks/coverage");

test("DB9 routes require document, database and reviewer grants and isolate the work ledger", async () => {
  for (const [route, grant] of Object.entries({
    "batch/diff": "database.documents.read",
    "batch/preview": "database.write",
    jobs: "database.read",
    "jobs/detail": "database.read",
    "jobs/approve": "database.governance.approve",
    "jobs/reject": "database.governance.approve",
    "jobs/execute": "database.read",
    "jobs/cancel": "database.read",
    "jobs/pause": "database.read",
    "jobs/resume": "database.read"
  })) {
    assert.equal(
      permissions.forRequest({ method: "POST", originalUrl: "/api/admin/core/database-explorer/" + route }),
      grant
    );
  }
  assert.throws(() => docs.safeCollection(Job.collection.collectionName), { statusCode: 403 });
  assert.equal(coverage.detail(batch.KIND).telemetryMode, "operation");
  await assert.rejects(jobs.list({ role: "admin" }, { kind: "unrecognized" }), { statusCode: 404 });
  await assert.rejects(jobs.command({ role: "admin" }, { id: { $ne: null } }, "execute"), { statusCode: 400 });
  await assert.rejects(
    batch.preview({ _id: new ObjectId(), role: "user" }, { op: "unset", field: "score", collection: "records" }),
    { statusCode: 403 }
  );
});
test("DB9 rejects unsafe or ambiguous operations before any collection read", async () => {
  const admin = { _id: new ObjectId(), role: "admin" };
  for (const data of [
    { op: "unset", field: "access_token" },
    { op: "rename", field: "a", to: "a" },
    { op: "rename", field: "__proto__", to: "b" },
    { op: "unset", field: "_id" },
    { op: "set", field: "a.b", value: 2 },
    { op: "set", field: "x", value: { _bsontype: "Long", low: 1 } },
    { op: "set", field: "x", value: { $numberLong: "9223372036854775808" } },
    { op: "add", field: "x", value: "Bearer private" },
    { op: "restore", fields: [] },
    { op: "restore", fields: ["token"] },
    { op: "restore", fields: Array(21).fill("x") }
  ]) {
    await assert.rejects(batch.preview(admin, { ...data, collection: "records" }), { statusCode: 400 });
  }
  for (const collection of ["users", "databasejobs", "auditlogs", "corejobs", "operationlocks"]) {
    await assert.rejects(batch.preview(admin, { op: "unset", field: "score", collection, database: "records" }), {
      statusCode: 403
    });
  }
});
