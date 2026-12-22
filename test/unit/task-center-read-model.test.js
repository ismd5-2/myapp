const test = require("node:test");
const assert = require("node:assert/strict");
const { filterTask } = require("../../services/tasks/readModel");

test("live Task Center entries respect category access and exist only during the native operation", async t => {
  const mongoose = require("mongoose");
  const OperationLock = require("../../models/OperationLock");
  const CronRun = require("../../models/CronRun");
  const live = require("../../services/tasks/liveChecks");
  const cronId = new mongoose.Types.ObjectId();
  const now = new Date();
  let lock;
  let cron = { _id: cronId, runId: "fixture", jobName: "Scheduled backup", createdAt: now, startedAt: now };
  t.mock.method(require("../../services/realtimeCluster"), "publish", async () => {});
  t.mock.method(require("../../services/tasks"), "notifyAllLocal", async () => {});
  Object.defineProperty(mongoose.connection, "readyState", { configurable: true, value: 1 });
  t.after(() => {
    delete mongoose.connection.readyState;
  });
  t.mock.method(OperationLock, "updateOne", async ({ _id }, update) => {
    lock = { _id, ...update.$set };
  });
  t.mock.method(OperationLock, "deleteOne", () => ({
    maxTimeMS: async () => {
      lock = null;
    }
  }));
  t.mock.method(OperationLock, "findOne", ({ _id }) => ({ lean: async () => (lock?._id === _id ? lock : null) }));
  t.mock.method(CronRun, "findOne", filter => {
    assert.equal(filter.trigger, "scheduled");
    assert.equal(filter.status, "running");
    assert.deepEqual(filter.systemTaskId, { $in: ["", null] });
    return {
      select() {
        return this;
      },
      lean: async () => cron
    };
  });
  const user = { role: "user", permissions: { admin: ["tasks.read", "updates.read"] } };
  const stop = await live.startUpdateCheck();
  const checkId = lock._id.split(":").at(-1);
  assert.ok(lock.expiresAt > now);
  assert.equal((await live.get(user, checkId)).liveOnly, true);
  assert.equal(await live.get(user, String(cronId)), null);
  assert.equal((await live.get({ role: "admin" }, String(cronId))).kind, "cron.run");
  await stop();
  cron = null;
  assert.equal(await live.get(user, checkId), null);
  assert.equal(await live.get({ role: "admin" }, String(cronId)), null);
});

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

test("metric cursors stay scoped across moving time windows and reject invalid filters", t => {
  const user = { role: "admin" };
  const filter = metric => filterTask({ user, query: { metric } });
  const first = filter("stale");
  t.mock.method(Date, "now", () => 1800000000000);
  assert.equal(first.fingerprint, filter("stale").fingerprint);
  assert.notEqual(first.fingerprint, filter("failed24h").fingerprint);
  assert.notEqual(first.fingerprint, filter("running").fingerprint);
  for (const metric of ["__proto__", "constructor", "active", ["queued"], { $ne: null }])
    assert.throws(() => filter(metric), { statusCode: 400 });
  assert.throws(() => filterTask({ user, query: { metric: "running", archived: "true" } }), { statusCode: 400 });
});
