"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const advisor = require("../../services/databaseAdvisor");
const permission = require("../../services/permissionEngine");

test("DB5 independent permission and no unsafe DSL or secret path", () => {
  assert.equal(
    permission.forRequest({ method: "POST", originalUrl: "/api/admin/core/database-explorer/advisor/explain" }),
    "database.performance.read"
  );
  assert.equal(
    permission.forRequest({ method: "GET", originalUrl: "/api/admin/core/database-explorer/advisor/usage" }),
    "database.performance.read"
  );
  assert.equal(
    permission.can(
      { role: "user", permissions: { admin: ["database.query.read", "database.index.write"] } },
      "database.performance.read"
    ),
    false
  );
  const good = {
    database: "db5_ci",
    collection: "records",
    conditions: [{ field: "status", op: "eq", type: "string", value: "ready" }]
  };
  assert.ok(advisor.scope(good).match.$and);
  for (const req of [
    { ...good, conditions: [] },
    { ...good, conditions: [{ field: "password", op: "eq", type: "string", value: "s" }] },
    { ...good, conditions: [{ field: "status", op: "bad", type: "string", value: "ready" }] },
    { ...good, $where: "1" },
    { ...good, conditions: [{ field: "status", op: "eq", type: "string", value: "ready", $ne: 1 }] },
    { ...good, conditions: [{ field: "status", op: "eq", type: "string", value: "x".repeat(5000) }] }
  ])
    assert.throws(
      () => advisor.scope(req),
      e => e.statusCode === 400
    );
  assert.throws(
    () => advisor.scope({ ...good, database: "admin" }),
    e => e.statusCode === 403
  );
});
test("DB5 detects nested planner stages and safely redacts sensitive metadata", () => {
  const plan = advisor.inspectPlan({ stage: "FETCH", inputStage: { stage: "IXSCAN", indexName: "status_1" } });
  assert.deepEqual(plan.stages, ["FETCH", "IXSCAN"]);
  assert.deepEqual(plan.indexes, ["status_1"]);
  assert.equal(plan.indexScan, true);
  const scan = advisor.inspectPlan({ stage: "COLLSCAN", filter: { password: "MUST_NOT_LEAK" } });
  assert.equal(scan.collectionScan, true);
  assert.equal(JSON.stringify(scan).includes("MUST_NOT_LEAK"), false);
  const meta = advisor.safeIndex({ name: "password_1", key: { password: 1, "profile.token": -1, kind: 1 } });
  assert.equal(meta.name, "(redacted)");
  assert.deepEqual(
    meta.fields.map(x => x.field),
    ["(redacted)", "(redacted)", "kind"]
  );
  const condition = [{ field: "status", op: "eq", type: "string", value: "ready" }];
  assert.deepEqual(advisor.suggest(condition, scan, []).candidate, [{ field: "status", direction: 1 }]);
  assert.equal(advisor.suggest(condition, scan, [{ fields: [{ field: "status", direction: 1 }] }]).candidate, null);
  assert.equal(
    advisor.suggest([{ field: "apiToken", op: "eq", type: "string", value: "x" }], scan, []).candidate,
    null
  );
});
