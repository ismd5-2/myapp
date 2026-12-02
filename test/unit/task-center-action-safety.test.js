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

test("GitHub controls require native authorization and send the exact run identity", async t => {
  const task = {
    _id: "507f1f77bcf86cd799439011",
    kind: "github.workflow.run",
    category: "update",
    status: "running",
    sourceNamespace: "github-actions",
    sourceId: "1414460988:123:2",
    metadata: { sha: "a".repeat(40) }
  };
  const SystemTask = require("../../models/SystemTask");
  const find = t.mock.method(SystemTask, "findById", () => ({ select: () => ({ lean: async () => task }) }));
  const save = t.mock.method(SystemTask, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(require("../../services/backgroundWrites"), "run", async work => work({ assertLease() {} }));
  t.mock.method(require("../../services/operationLock"), "run", async (_kind, work) => work({ assert() {} }));
  const audit = t.mock.method(require("../../services/audit"), "record", async () => true);
  const host = t.mock.method(require("../../services/systemUpdates"), "run", async () => ({
    runId: 123,
    accepted: true
  }));
  await assert.rejects(
    actions.execute({
      req: { user: { role: "user", permissions: { admin: ["tasks.read", "tasks.actions", "updates.read"] } } },
      task,
      action: "cancel"
    }),
    { statusCode: 403 }
  );
  assert.equal(find.mock.callCount(), 0);
  const req = { user: { role: "admin" } };
  const result = await actions.execute({ req, task, action: "cancel" });
  assert.deepEqual(result, { action: "cancel", status: "requested", nativeAction: true });
  assert.equal(audit.mock.callCount(), 1);
  const [command, json] = host.mock.calls[0].arguments;
  assert.equal(command, "github-center-action");
  assert.deepEqual(JSON.parse(json), { action: "run_cancel", runId: 123, runAttempt: 2, runSha: task.metadata.sha });
  assert.equal(task.status, "running");
  await assert.rejects(actions.execute({ req, task, action: "retry" }), { statusCode: 409 });
  assert.equal(host.mock.callCount(), 1);
  task.status = "cancelled";
  const restarted = await actions.execute({ req, task, action: "retry" });
  assert.equal(restarted.status, "requested");
  assert.equal(JSON.parse(host.mock.calls[1].arguments[1]).action, "run_rerun");
  assert.ok(save.mock.calls[0].arguments[1].$set.githubRerunWatchUntil > new Date());
});
