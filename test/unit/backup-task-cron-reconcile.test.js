"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const projector = require("../../services/tasks/projector");
const registry = require("../../services/tasks/registry");

const taskId = "507f1f77bcf86cd799439011";
const jobId = "507f1f77bcf86cd799439012";
const cron = () => ({
  kind: "cron.run",
  sourceNamespace: "cron-run",
  sourceId: "native-run-1",
  linkTaskId: taskId,
  resource: { type: "cron-job", id: jobId },
  status: "success",
  isTerminal: true,
  sourceVersion: 100,
  title: "Cron"
});

test("a missing restored cron link is observed by native identity without reviving the old task", async t => {
  t.mock.method(SystemTask, "findById", async () => null);
  let current = null;
  t.mock.method(SystemTask, "findOne", async () => current);
  const create = t.mock.method(registry, "create", async input => {
    current = { ...input, _id: new mongoose.Types.ObjectId(), lastReconciledAt: new Date() };
    return { task: current, created: true };
  });
  const events = t.mock.method(registry, "recordEvent", async () => {});
  t.mock.method(registry, "notify", async () => {});
  const first = await projector.apply("cron-run", cron(), { correction: true });
  const second = await projector.apply("cron-run", cron(), { correction: true });
  assert.equal(first.created, true);
  assert.equal(second.stale, true);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(events.mock.callCount(), 1);
  assert.equal(String(first.task._id) === taskId, false);
  assert.equal(first.task.sourceId, "native-run-1");
  assert.equal(first.task.metadata.nativeTaskHistoryMissing, true);
  assert.equal(first.task.linkTaskId, null);
});

test("missing links from other adapters and conflicting existing cron links still fail closed", async t => {
  const findById = t.mock.method(SystemTask, "findById", async () => null);
  const findOne = t.mock.method(SystemTask, "findOne", async () => null);
  await assert.rejects(
    projector.apply("core-job", { ...cron(), kind: "core.job", sourceNamespace: "core-job" }),
    error => error.code === "task_link_target_missing"
  );
  const legacy = {
    _id: new mongoose.Types.ObjectId(taskId),
    kind: "cron",
    sourceNamespace: "system-task",
    sourceId: taskId,
    metadata: { runId: "native-run-1", jobId },
    status: "success"
  };
  findById.mock.mockImplementation(async () => legacy);
  const result = await projector.apply("cron-run", cron(), { correction: true });
  assert.equal(result.linkedLegacy, true);
  assert.equal(result.applied, false);
  assert.deepEqual(result.task, legacy);
  // Before Unified Task Center existed, direct Cron tasks had no source
  // identity fields. Their independent run/job metadata must still match.
  const preCenter = { ...legacy, sourceNamespace: undefined, sourceId: undefined };
  findById.mock.mockImplementation(async () => preCenter);
  assert.equal((await projector.apply("cron-run", cron())).linkedLegacy, true);
  for (const changed of [
    { ...preCenter, metadata: { ...preCenter.metadata, runId: "other" } },
    { ...preCenter, sourceNamespace: "system-task" },
    { ...preCenter, sourceId: taskId },
    { ...legacy, metadata: { ...legacy.metadata, runId: "other" } },
    { ...legacy, metadata: { ...legacy.metadata, jobId: "other" } },
    { ...legacy, sourceId: "different" },
    { ...legacy, kind: "backup" }
  ]) {
    findById.mock.mockImplementation(async () => changed);
    await assert.rejects(projector.apply("cron-run", cron()), error => error.code === "task_native_identity_conflict");
  }
  findById.mock.mockImplementation(async () => legacy);
  findOne.mock.mockImplementation(async () => ({ _id: new mongoose.Types.ObjectId() }));
  await assert.rejects(projector.apply("cron-run", cron()), error => error.code === "task_native_identity_conflict");
});
