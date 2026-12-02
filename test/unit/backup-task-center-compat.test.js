"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const kinds = require("../../services/tasks/kinds");
const access = require("../../services/tasks/access");
const readModel = require("../../services/tasks/readModel");
const taskCenter = require("../../services/tasks");
const SystemTask = require("../../models/SystemTask");

const user = grants => ({ role: "user", permissions: { admin: grants } });
const backupReader = user(["tasks.read", "backups.read"]);

test("serialized preflight rejection cannot report completion from a legacy host receipt", () => {
  const task = readModel.serialized(
    {
      _id: "restore",
      kind: "backup.restore.full",
      category: "backup",
      sourceNamespace: "backup-host",
      nativeStatus: "rejected",
      status: "failed",
      stage: "preflight",
      progressMode: "determinate",
      progress: 100,
      progressCompleted: 100,
      progressTotal: 100
    },
    backupReader
  );
  assert.equal(task.progress, null);
  assert.equal(task.progressCompleted, null);
  assert.equal(task.progressMode, "indeterminate");
  assert.equal(task.stage, "preflight");
});

test("backup imports are catalogued and scoped as backup tasks without widening other grants", () => {
  const kind = kinds.get("backup_import");
  assert.equal(kind.category, "backup");
  assert.equal(kind.riskLevel, "high");
  for (const category of [undefined, null, "", "other", "backup"]) {
    const task = { kind: "backup_import", category };
    assert.equal(kinds.categoryForTask(task), "backup");
    assert.equal(access.canReadTask(backupReader, task), true);
    assert.equal(access.canReadTask(user(["tasks.read"]), task), false);
    assert.equal(access.canReadTask(user(["backups.read"]), task), false);
  }
  assert.equal(access.canReadTask(backupReader, { kind: "unrelated", category: "other" }), false);
  assert.equal(access.canReadTask(backupReader, { kind: "backup_import", category: "security" }), false);
  assert.equal(kinds.categoryForTask({ kind: "backup_import", category: "security" }), "security");

  const scope = access.queryScope(backupReader);
  assert.deepEqual(scope.$or[0], { category: "backup" });
  assert.ok(scope.$or[1].kind.$in.includes("backup_import"));
  assert.deepEqual(scope.$or[2], { category: "other", kind: "backup_import" });
  assert.deepEqual(access.queryScope(user(["tasks.read"])), { _id: { $exists: false } });
});

test("backup category filters and serialization include only the misclassified import compatibility case", () => {
  const { filter } = readModel.filterTask({
    user: backupReader,
    query: { category: "backup", archived: "true", q: "backup" }
  });
  assert.deepEqual(filter.$and[0], {
    $or: [{ category: { $in: ["backup"] } }, { kind: "backup_import", category: { $in: ["", null, "other"] } }]
  });
  assert.deepEqual(filter.$and[1], { $or: [{ archivedAt: { $ne: null } }, { "_trash.id": { $exists: true } }] });
  assert.equal(filter.$and.length, 3, "archive and search conditions must not discard the category condition");

  const other = readModel.filterTask({ user: { role: "admin" }, query: { category: "other" } }).filter;
  assert.deepEqual(other.$and[0], { $or: [{ category: "other", kind: { $ne: "backup_import" } }] });
  const mixed = readModel.filterTask({ user: backupReader, query: { category: "backup,other" } }).filter;
  assert.deepEqual(mixed.$and[0].$or[0], { category: { $in: ["backup", "other"] } });

  const serialized = readModel.serialized(
    { _id: "task-1", kind: "backup_import", category: "other", title: "Import", status: "running" },
    backupReader
  );
  assert.equal(serialized.category, "backup");
  assert.equal(serialized.capabilities.viewLogs, false);
});

test("live snapshots normalize legacy imports but do not reveal unrelated tasks", async t => {
  let queried;
  const rows = [
    { _id: "task-1", kind: "backup_import", category: "other", title: "Import", status: "running" },
    { _id: "task-2", kind: "unrelated", category: "other", title: "Other", status: "running" }
  ];
  t.mock.method(SystemTask, "find", filter => {
    queried = filter;
    return {
      sort() {
        return this;
      },
      limit() {
        return this;
      },
      populate() {
        return this;
      },
      async lean() {
        return rows;
      }
    };
  });
  const snapshot = await taskCenter.snapshot(backupReader);
  assert.deepEqual(queried, access.queryScope(backupReader));
  assert.deepEqual(
    snapshot.items.map(task => [task.id, task.category]),
    [["task-1", "backup"]]
  );
  assert.deepEqual((await taskCenter.snapshot(user(["tasks.read"]))).items, []);
});
