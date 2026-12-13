const test = require("node:test");
const assert = require("node:assert/strict");
const {
  FORMAT_VERSION,
  PRESERVED_COLLECTIONS,
  preservesCollection,
  safeBackupId,
  confirmationFor,
  validateManifest
} = require("../../services/backupFormat");

test("backup id rejects traversal and accepts generated ids", () => {
  assert.equal(safeBackupId("../secret"), null);
  assert.equal(safeBackupId("2026-09-27T01-02-03"), "2026-09-27T01-02-03");
});

test("only v2 EJSON manifests are restorable", () => {
  assert.equal(validateManifest({ database: "q", collections: [] }).restorable, false);
  const result = validateManifest({
    formatVersion: FORMAT_VERSION,
    encoding: "mongodb-ejson",
    collections: [{ name: "users", documents: 2 }]
  });
  assert.equal(result.restorable, true);
});

test("restore confirmation is explicit and backup-specific", () => {
  assert.equal(confirmationFor("2026-09-27T01-02-03"), "RESTORE 2026-09-27T01-02-03");
});

test("the operational restore boundary matches the actual model collections", () => {
  const models = [
    "OperationLock",
    "SystemTask",
    "TaskEvent",
    "TaskStep",
    "TaskReconcileCheckpoint",
    "TaskNotificationReceipt",
    "TaskCenterSettings",
    "WorkerPresence"
  ];
  const names = models.map(name => require("../../models/" + name).collection.name);
  assert.deepEqual([...PRESERVED_COLLECTIONS].sort(), names.sort());
  for (const name of names) assert.equal(preservesCollection(name), true, name);
  assert.equal(preservesCollection("users"), false);
  assert.equal(preservesCollection("corejobs"), false);
  assert.equal(preservesCollection("taskevents_other"), false);
  assert.equal(Object.isFrozen(PRESERVED_COLLECTIONS), true);
});

test("old v2 Task Center entries remain valid while locks and systemtasks stay forbidden in manifests", () => {
  const manifest = { formatVersion: FORMAT_VERSION, encoding: "mongodb-ejson", collections: [] };
  for (const name of PRESERVED_COLLECTIONS) {
    const result = validateManifest({ ...manifest, collections: [{ name, documents: 0 }] });
    assert.equal(result.restorable, !["operationlocks", "systemtasks"].includes(name), name);
  }
});
