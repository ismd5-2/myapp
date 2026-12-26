const test = require("node:test");
const assert = require("node:assert/strict");
const { filterTask } = require("../../services/tasks/readModel");

function summarySocket(userId, grants) {
  const data = {
    userId,
    authSessionId: "session-" + userId,
    user: { _id: userId, role: "user", permissions: { admin: grants } },
    adminAccessVerified: true,
    expiresAt: Date.now() + 60000
  };
  const socket = { data, connected: true };
  const handler = require("../../services/tasks").summaryHandler(socket);
  return {
    socket,
    async request() {
      let result;
      await handler(response => (result = response));
      return result;
    }
  };
}

test("Task Center summary shares only concurrent reads on the same authorized socket", async t => {
  const tasks = require("../../services/tasks");
  const first = summarySocket("first", ["tasks.read"]);
  const second = summarySocket("second", ["system.read"]);
  const pending = Promise.withResolvers();
  const reads = t.mock.method(tasks.readModel, "summary", async ({ user }) => {
    if (user._id === "first") await pending.promise;
    return { total: user._id === "first" ? 1 : 7 };
  });
  const initial = first.request();
  first.socket.data.user = structuredClone(first.socket.data.user);
  const concurrent = first.request();
  assert.deepEqual(await second.request(), { summary: { total: 7 } });
  assert.equal(reads.mock.callCount(), 2);
  pending.resolve();
  assert.deepEqual(await initial, { summary: { total: 1 } });
  assert.deepEqual(await concurrent, { summary: { total: 1 } });
  assert.deepEqual(await first.request(), { summary: { total: 1 } });
  assert.equal(reads.mock.callCount(), 3);
});

test("Task Center summary checks the session and domain grants before reading and again before replying", async t => {
  const tasks = require("../../services/tasks");
  const reads = t.mock.method(tasks.readModel, "summary", async () => ({ total: 42 }));
  assert.deepEqual(await summarySocket("denied", []).request(), { error: "forbidden" });
  assert.equal(reads.mock.callCount(), 0);
  const scoped = summarySocket("scoped", ["tasks.read", "cron.read"]);
  const previous = scoped.request();
  scoped.socket.data.user.permissions.admin = ["tasks.read"];
  assert.deepEqual(await scoped.request(), { error: "busy" });
  assert.deepEqual(await previous, { error: "forbidden" });
  assert.equal(reads.mock.callCount(), 1);
  for (const revoke of [
    socket => (socket.connected = false),
    socket => (socket.data.adminAccessVerified = false),
    socket => (socket.data.sessionInvalid = true),
    socket => (socket.data.expiresAt = 0),
    socket => (socket.data.user.permissions.admin = [])
  ]) {
    const { request, socket } = summarySocket("scoped", ["tasks.read", "cron.read"]);
    const result = request();
    revoke(socket);
    assert.deepEqual(await result, { error: "forbidden" });
  }
  const { request } = summarySocket("retry", ["tasks.read"]);
  reads.mock.mockImplementationOnce(async () => {
    throw new Error("internal detail");
  });
  assert.deepEqual(await request(), { error: "unavailable" });
  assert.deepEqual(await request(), { summary: { total: 42 } });
});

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
