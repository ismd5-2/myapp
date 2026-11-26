const test = require("node:test");
const assert = require("node:assert/strict");
const actions = require("../../services/tasks/actions");

test("Task Center rejects generic destructive/native actions even for an admin", async () => {
  const task = {
    _id: "507f1f77bcf86cd799439011",
    kind: "backup.restore.full",
    category: "backup",
    status: "running",
    isTerminal: false
  };
  for (const action of ["retry", "cancel", "resume", "rollback", "restore", "deploy", "purge", "ssh", "unlock"]) {
    await assert.rejects(
      actions.execute({ req: { user: { role: "admin" } }, task, action }),
      error => error.code === "task_action_unsupported"
    );
  }
});
