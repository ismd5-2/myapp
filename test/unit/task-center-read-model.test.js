const test = require("node:test");
const assert = require("node:assert/strict");
const { filterTask } = require("../../services/tasks/readModel");

test("Task Center list archive filter follows the existing Trash tombstone contract", () => {
  const user = { role: "admin" };
  const active = filterTask({ user, query: {} }).filter;
  assert.equal(active.archivedAt, null);
  assert.deepEqual(active._trash, { $exists: false });

  const archived = filterTask({ user, query: { archived: "true" } }).filter;
  assert.deepEqual(archived.$and[0].$or, [{ archivedAt: { $ne: null } }, { "_trash.id": { $exists: true } }]);
  const archivedSearch = filterTask({ user, query: { archived: "true", q: "backup" } }).filter;
  assert.equal(archivedSearch.$and.length, 2);
  assert.ok(archivedSearch.$and.every(item => item.$or));

  const explicitlyActive = filterTask({ user, query: { archived: "false" } }).filter;
  assert.equal(explicitlyActive.archivedAt, null);
  assert.deepEqual(explicitlyActive._trash, { $exists: false });
});

test("GitHub and System list scopes separate workflow runs before generating pagination cursors", () => {
  const user = { role: "admin" };
  const github = filterTask({ user, query: { taskGroup: "github", status: "running", q: "run" } });
  const system = filterTask({ user, query: { taskGroup: "system", status: "running", q: "run" } });

  assert.deepEqual(github.filter.$and[0].$or, [
    { sourceNamespace: "github-actions" },
    { sourceNamespace: { $in: ["", null] }, kind: "github.workflow.run" }
  ]);
  assert.deepEqual(system.filter.$and[0].$nor, github.filter.$and[0].$or);
  assert.deepEqual(system.filter.$and[1], github.filter.$and[1]);
  assert.notEqual(github.fingerprint, system.fingerprint);
  assert.throws(() => filterTask({ user, query: { taskGroup: "invalid" } }), { statusCode: 400 });
});
