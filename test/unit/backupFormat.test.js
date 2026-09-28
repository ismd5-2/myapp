const test = require("node:test");
const assert = require("node:assert/strict");
const { FORMAT_VERSION, safeBackupId, confirmationFor, validateManifest } = require("../../services/backupFormat");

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
