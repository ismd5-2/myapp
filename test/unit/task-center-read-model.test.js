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
