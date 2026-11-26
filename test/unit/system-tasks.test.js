const test = require("node:test");
const assert = require("node:assert/strict");
const tasks = require("../../services/systemTasks");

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
