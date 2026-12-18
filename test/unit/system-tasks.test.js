const test = require("node:test");
const assert = require("node:assert/strict");
const tasks = require("../../services/systemTasks");
const SystemTask = require("../../models/SystemTask");
const taskCenter = require("../../services/tasks");
const { serializeTask } = require("../../services/tasks/redaction");

test("background task metadata is bounded and keeps only scalar safe keys", () => {
  const long = "x".repeat(400);
  const value = tasks.safeMetadata({
    backupId: "backup-1",
    apiKey: "SYNTHETIC_KEY",
    version: 2,
    enabled: true,
    nested: { secret: "no" },
    "bad key": "no",
    long
  });
  assert.equal(JSON.stringify(value).includes("SYNTHETIC_KEY"), false);
  assert.deepEqual(value, {
    backupId: "backup-1",
    version: 2,
    enabled: true,
    long: "x".repeat(228) + "…[TRUNCATED]"
  });
});

test("background task serialization exposes safe actor data and progress", () => {
  const item = tasks.serialize({
    _id: "task-1",
    kind: "backup",
    title: "Create backup",
    status: "running",
    progress: 50,
    message: "working",
    actor: { _id: "user-1", name: "Admin", email: "admin@example.com" },
    metadata: { backupId: "backup-1" },
    startedAt: new Date("2026-10-04T00:00:00Z")
  });
  assert.equal(item.id, "task-1");
  assert.equal(item.actor.name, "Admin");
  assert.equal(item.progress, 50);
  assert.deepEqual(item.metadata, { backupId: "backup-1" });
});

test("worker reports measured counters, then clears them at the next phase", async t => {
  const updates = [];
  t.mock.method(SystemTask, "create", async value => value);
  t.mock.method(SystemTask, "updateOne", async (filter, patch) => {
    assert.equal(filter.status, "running");
    assert.ok(filter.runToken);
    updates.push(patch.$set);
    return { matchedCount: 1 };
  });
  t.mock.method(taskCenter, "recordEvent", async () => ({}));
  t.mock.method(taskCenter, "notifyLocal", async () => {});
  t.mock.method(require("../../services/realtimeCluster"), "publish", async () => {});
  t.mock.method(require("../../services/eventBus"), "emit", async () => {});
  const task = await tasks.start({ kind: "storage.copy", title: "Copy files" });
  try {
    await task.update({ completed: 0, total: 10, unit: "files", stage: "storage_copying" });
    await task.update({ completed: 4, total: 10, unit: "files", stage: "storage_copying" });
    await task.update({ stage: "finalizing" });
    await task.update(95, "Legacy stage");
    await task.update(0);
    await task.update({ percent: 12.5, stage: "upload" });
    await task.update({ completed: 7, unit: "items" });

    const visible = updates.map(fields => serializeTask({ status: "running", ...fields }));
    assert.deepEqual(
      visible.map(item => [item.progressMode, item.progress, item.progressCompleted, item.progressTotal, item.stage]),
      [
        ["determinate", 0, 0, 10, "storage_copying"],
        ["determinate", 40, 4, 10, "storage_copying"],
        ["indeterminate", null, null, null, "finalizing"],
        ["determinate", 95, null, null, ""],
        ["determinate", 0, null, null, ""],
        ["determinate", 12.5, null, null, "upload"],
        ["indeterminate", null, 7, null, ""]
      ]
    );
    await task.update(95);
    assert.equal(updates.at(-1).progress, 95, "legacy snapshots keep their numeric field");
  } finally {
    await task.success();
  }
  const finished = serializeTask({ ...updates.at(-2), ...updates.at(-1) });
  assert.equal(finished.progress, 100);
  assert.equal(finished.progressMode, "determinate");
});

test("lease recovery scopes both the scan and write fence to internal tasks", async t => {
  for (const service of ["retentionExecution", "repairCenter", "nginxManager"])
    t.mock.method(require("../../services/" + service), "recoverExpired", async () => {});
  const finalize = t.mock.method(require("../../services/tasks/deletion"), "finalize", async () => {});
  let query;
  t.mock.method(SystemTask, "find", filter => {
    query = filter;
    return {
      select: () => ({
        sort: () => ({
          limit: () => ({ lean: async () => [{ _id: "legacy", status: "running" }] })
        })
      })
    };
  });
  const transition = t.mock.method(taskCenter, "transition", async () => ({}));
  t.mock.method(taskCenter, "notifyAllLocal", async () => {});
  t.mock.method(require("../../services/realtimeCluster"), "publish", async () => {});
  await tasks.recoverExpired();
  assert.equal(finalize.mock.callCount(), 1);
  const { expectedFilter } = transition.mock.calls[0].arguments[2];
  assert.deepEqual(expectedFilter.$and, query.$and);
  assert.deepEqual(query.$and[1].$or[0], { sourceNamespace: "system-task" });
  assert.deepEqual(query.$and[1].$or[1].sourceId, { $in: ["", null] });
  assert.equal(expectedFilter.archivedAt, null);
});

test("scheduled Cron reports flat worker counters and clears measurements on a stage change", async t => {
  const cron = require("../../services/tasks/liveChecks");
  const updates = [];
  t.mock.method(require("../../models/CronRun"), "updateOne", async (_filter, patch) => updates.push(patch.$set));
  t.mock.method(taskCenter, "notifyAllLocal", async () => {});
  t.mock.method(require("../../services/realtimeCluster"), "publish", async () => {});
  const handle = cron.scheduledRun("cron");
  await handle.update({ stage: "retention_local", completed: 3, total: 8, unit: "items" });
  await handle.update({ stage: "finalizing" });
  await handle.update({ progress: 85 });
  assert.equal(updates[0]["taskCenterProgress.progressUnit"], "items");
  assert.deepEqual(
    updates.map(fields => fields["taskCenterProgress.progress"]),
    [37.5, null, 85]
  );
});
