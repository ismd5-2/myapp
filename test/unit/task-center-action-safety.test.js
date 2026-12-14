const test = require("node:test");
const assert = require("node:assert/strict");
const actions = require("../../services/tasks/actions");

test("filtered deletion walks past 50 records per page and keeps the original selection boundary", async t => {
  const SystemTask = require("../../models/SystemTask");
  const baseTime = Date.now() - 60_000;
  const rows = Array.from({ length: 123 }, (_, index) => ({
    _id: (index + 1).toString(16).padStart(24, "0"),
    createdAt: new Date(baseTime - index),
    kind: "core.job",
    category: "application",
    status: "running"
  }));
  const deleted = new Set();
  t.mock.method(require("../../services/backgroundWrites"), "run", async work => work({ assertLease() {} }));
  t.mock.method(require("../../services/audit"), "transaction", async (_req, _info, work) =>
    work({ session: {}, afterCommit() {} })
  );
  t.mock.method(SystemTask, "find", query => {
    const ids = query.$and[0]._id?.$in;
    const selection = ids ? query.$and[1] : query.$and[0];
    const cutoff = selection.$and[2].createdAt.$lte;
    assert.deepEqual(selection.$and[1].status, { $in: ["running"] });
    const before = ids ? null : query.$and[1].$or?.[0].createdAt.$lt;
    const matches = rows.filter(
      row =>
        row.createdAt <= cutoff &&
        !deleted.has(row._id) &&
        (!ids || ids.includes(row._id)) &&
        (!before || row.createdAt < before)
    );
    let limit = matches.length;
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      session() {
        return this;
      },
      limit(count) {
        limit = count;
        return this;
      },
      async lean() {
        return matches.slice(0, limit);
      }
    };
  });
  t.mock.method(SystemTask, "updateOne", async query => deleted.add(query._id));
  const input = {
    req: { user: { role: "admin" } },
    filters: { taskGroup: "system", archived: "false", status: "running" },
    confirmation: "DELETE_FILTERED_TASK_RECORDS"
  };
  const first = await actions.deleteMany(input);
  assert.equal(first.deferred, 50);
  assert.ok(first.nextCursor);
  rows.unshift({ ...rows[0], _id: "f".repeat(24), createdAt: new Date(Date.now() + 5000) });
  await assert.rejects(
    actions.deleteMany({ ...input, filters: { ...input.filters, status: "success" }, cursor: first.nextCursor }),
    { code: "task_cursor_invalid" }
  );
  const second = await actions.deleteMany({ ...input, cursor: first.nextCursor });
  const last = await actions.deleteMany({ ...input, cursor: second.nextCursor });
  assert.equal(second.deferred, 50);
  assert.equal(last.deferred, 23);
  assert.equal(last.nextCursor, null);
  assert.equal(deleted.size, 123);
  assert.equal(deleted.has("f".repeat(24)), false);
});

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
    sourceId: "78102345:123:2",
    metadata: { repositoryId: 78102345, sha: "a".repeat(40) }
  };
  const SystemTask = require("../../models/SystemTask");
  const find = t.mock.method(SystemTask, "findById", () => ({ select: () => ({ lean: async () => task }) }));
  const save = t.mock.method(SystemTask, "updateOne", async () => ({ matchedCount: 1 }));
  t.mock.method(require("../../services/backgroundWrites"), "run", async work => work({ assertLease() {} }));
  t.mock.method(require("../../services/operationLock"), "run", async (_kind, work) => work({ assert() {} }));
  const audit = t.mock.method(require("../../services/audit"), "record", async () => true);
  const active = { repository: "fixture/app", repositoryId: task.metadata.repositoryId, generation: "a".repeat(64) };
  t.mock.method(require("../../services/systemUpdates"), "readProduction", async () => active);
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
  active.repositoryId++;
  await assert.rejects(actions.execute({ req, task, action: "cancel" }), { statusCode: 409 });
  active.repositoryId--;
  await assert.rejects(actions.execute({ req, task, action: "retry" }), { statusCode: 409 });
  assert.equal(host.mock.callCount(), 1);
  task.status = "cancelled";
  const restarted = await actions.execute({ req, task, action: "retry" });
  assert.equal(restarted.status, "requested");
  assert.equal(JSON.parse(host.mock.calls[1].arguments[1]).action, "run_rerun");
  assert.ok(save.mock.calls[0].arguments[1].$set.githubRerunWatchUntil > new Date());
  task.status = "failed";
  await assert.rejects(actions.execute({ req, task, action: "failed_jobs" }), { statusCode: 409 });
  task.capabilities = { retry: true };
  const previousMode = process.env.CI_STUDIO_MODE;
  try {
    process.env.CI_STUDIO_MODE = "read";
    await assert.rejects(actions.execute({ req, task, action: "failed_jobs" }), { statusCode: 403 });
    assert.equal(host.mock.callCount(), 2);
  } finally {
    if (previousMode === undefined) delete process.env.CI_STUDIO_MODE;
    else process.env.CI_STUDIO_MODE = previousMode;
  }
  await actions.execute({ req, task, action: "failed_jobs" });
  assert.deepEqual(JSON.parse(host.mock.calls[2].arguments[1]), {
    action: "run_rerun_failed",
    runId: 123,
    runAttempt: 2,
    runSha: task.metadata.sha
  });
  task.githubRerunWatchUntil = new Date(Date.now() + 60000);
  await assert.rejects(actions.execute({ req, task, action: "failed_jobs" }), { statusCode: 409 });
  assert.equal(host.mock.callCount(), 3);
});

test("Task Center exposes native controls only for valid source, permission and supported state", () => {
  const native = require("../../services/tasks/nativeActions");
  const access = require("../../services/tasks/access");
  const admin = { role: "admin" };
  const user = grants => ({ role: "user", permissions: { admin: ["tasks.read", "tasks.actions", ...grants] } });
  const id = "507f1f77bcf86cd799439011";
  const core = { kind: "core.job", sourceNamespace: "core-job", sourceId: id, status: "queued" };
  assert.equal(native.control(core, user(["jobs.read"])).cancel, false);
  assert.equal(native.control(core, user(["jobs.write"])).cancel, true);
  assert.equal(native.control({ ...core, status: "running" }, admin).cancel, false);
  assert.equal(native.control({ ...core, kind: "backup.restore.full" }, admin).cancel, false);
  assert.equal(native.control({ ...core, status: "failed" }, admin).retry, true);
  const copy = {
    _id: id,
    kind: "storage.copy",
    sourceNamespace: "system-task",
    status: "running",
    leaseUntil: new Date(Date.now() + 60000).toISOString(),
    capabilities: { cooperativeCancel: true }
  };
  assert.equal(native.control(copy, admin).cancel, true);
  assert.equal(native.control({ ...copy, cancelRequestedAt: new Date() }, admin).cancel, false);
  assert.equal(
    native.control({ ...copy, status: "failed", metadata: { storageVersion: "original" } }, admin).retry,
    true
  );
  const admitted = native.control(
    { ...copy, status: "failed", nativeRetryAdmittedAt: new Date(), metadata: { storageVersion: "original" } },
    admin
  );
  assert.equal(admitted.retry, false);
  assert.equal(admitted.reasons.retry, "native_retry_admitted");
  const verify = {
    kind: "backup_verify",
    sourceNamespace: "system-task",
    status: "failed",
    metadata: { backupId: "2033-01-01T00-00-00-000Z" }
  };
  assert.equal(native.control(verify, user(["backups.verify"])).retry, true);
  assert.equal(native.control(verify, user(["backups.read"])).retry, false);
  const email = { kind: "email.batch.send", sourceNamespace: "email", sourceId: id, status: "running" };
  assert.equal(native.control(email, user(["email.write"])).cancel, true);
  assert.equal(native.control({ ...email, status: "unknown" }, admin).retry, false);
  assert.equal(access.canDelete(user(["system.write"])), false);
  assert.equal(access.canDelete(admin), true);
  assert.equal(access.canReadTask(admin, { ...core, deletedAt: new Date() }), false);
});

test("Task Center deletion requires explicit record IDs and permanent-delete confirmation", () => {
  const admin = { user: { role: "admin" } };
  const id = "507f1f77bcf86cd799439011";
  assert.throws(() => actions.deleteMany({ req: admin, ids: [id] }), { statusCode: 400 });
  assert.throws(
    () =>
      actions.deleteMany({
        req: admin,
        ids: [{ $ne: null }],
        confirmation: "DELETE_TASK_RECORDS"
      }),
    { statusCode: 400 }
  );
  assert.throws(
    () =>
      actions.deleteMany({
        req: { user: { role: "user", permissions: { admin: ["system.read", "system.write"] } } },
        ids: [id],
        confirmation: "DELETE_TASK_RECORDS"
      }),
    { statusCode: 403 }
  );
});
