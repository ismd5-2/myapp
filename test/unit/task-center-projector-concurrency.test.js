const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const SystemTask = require("../../models/SystemTask");
const TaskEvent = require("../../models/TaskEvent");
const projector = require("../../services/tasks/projector");

function fakeModels(initial, { barrierReads = 0 } = {}) {
  let task = { ...initial };
  const events = [];
  const restores = [];
  let reads = 0;
  let releaseBarrier;
  const barrier = new Promise(resolve => (releaseBarrier = resolve));

  const replace = (target, key, value) => {
    const hadOwn = Object.hasOwn(target, key);
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { value, writable: true, configurable: true });
    restores.push(() => (hadOwn ? Object.defineProperty(target, key, descriptor) : delete target[key]));
  };
  const matches = filter => {
    if (filter._id && String(filter._id) !== String(task._id)) return false;
    if (filter.version !== undefined && filter.version !== task.version) return false;
    if (filter.status !== undefined && filter.status !== task.status) return false;
    if (filter.sourceId && typeof filter.sourceId === "object" && Array.isArray(filter.sourceId.$in)) {
      if (!filter.sourceId.$in.includes(task.sourceId)) return false;
    } else if (filter.sourceId !== undefined && filter.sourceId !== task.sourceId) return false;
    if (filter.parentTaskId !== undefined && String(filter.parentTaskId || "") !== String(task.parentTaskId || ""))
      return false;
    return true;
  };

  replace(SystemTask, "findById", () => {
    const snapshot = { ...task };
    const read = ++reads;
    const pending = (async () => {
      if (barrierReads && read <= barrierReads) {
        if (read === barrierReads) releaseBarrier();
        await barrier;
      }
      return snapshot;
    })();
    return {
      lean: () => pending,
      then: (resolve, reject) => pending.then(resolve, reject)
    };
  });
  replace(SystemTask, "findOne", filter => {
    if (filter.sourceNamespace === task.sourceNamespace && filter.sourceId === task.sourceId && task.sourceId)
      return { ...task };
    return null;
  });
  replace(SystemTask, "updateOne", async (filter, update) => {
    if (Array.isArray(filter.$or)) {
      if (task.lastSourceSeq == null) task.lastSourceSeq = 0;
      return { matchedCount: 1 };
    }
    if (!matches(filter)) return { matchedCount: 0 };
    if (update.$set) Object.assign(task, update.$set);
    return { matchedCount: 1 };
  });
  replace(SystemTask, "findOneAndUpdate", (filter, update) => {
    if (!matches(filter)) return { select: () => ({ lean: async () => null }) };
    for (const [key, amount] of Object.entries(update.$inc || {})) task[key] = Number(task[key] || 0) + amount;
    return { select: () => ({ lean: async () => ({ ...task }) }) };
  });
  replace(TaskEvent, "findOne", () => ({ lean: async () => null }));
  replace(TaskEvent, "create", async input => {
    const event = { ...input, _id: new mongoose.Types.ObjectId() };
    events.push(event);
    return event;
  });

  return {
    get task() {
      return task;
    },
    events,
    restore() {
      for (const restore of restores.reverse()) restore();
    }
  };
}

function baseTask(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId("507f1f77bcf86cd799439011"),
    kind: "core.job",
    category: "application",
    status: "queued",
    isTerminal: false,
    source: "core-job",
    sourceNamespace: "core-job",
    sourceId: "native-job-1",
    sourceVersion: 10,
    version: 1,
    resourceScope: "",
    progress: null,
    progressMode: "indeterminate",
    progressCompleted: null,
    progressTotal: null,
    lastSourceSeq: 0,
    ...overrides
  };
}

test("concurrent native observations preserve the highest source version when both transition to the same status", async t => {
  const fake = fakeModels(baseTask(), { barrierReads: 2 });
  t.after(() => fake.restore());
  const observation = sourceVersion => ({
    kind: "core.job",
    sourceNamespace: "core-job",
    sourceId: "native-job-1",
    sourceVersion,
    status: "failed",
    nativeStatus: "failed",
    title: "Job",
    stage: sourceVersion === 12 ? "latest" : "older"
  });

  const results = await Promise.all([
    projector.apply("core-job", observation(11)),
    projector.apply("core-job", observation(12))
  ]);

  assert.equal(fake.task.sourceVersion, 12);
  assert.equal(fake.task.status, "failed");
  assert.equal(fake.task.stage, "latest");
  assert.equal(results[1].applied, true);
  assert.ok((results[0].applied && !results[0].stale) || (!results[0].applied && results[0].stale));
  assert.ok(fake.events.some(event => event.nextStatus === "failed"));
});

test("authoritative progress observation clears previous error details on success", async t => {
  const fake = fakeModels(baseTask({ status: "unknown", errorCode: "worker_lease_expired", errorMessage: "expired" }));
  t.after(() => fake.restore());
  await projector.apply("core-job", {
    kind: "core.job",
    sourceNamespace: "core-job",
    sourceId: "native-job-1",
    sourceVersion: 12,
    status: "success",
    nativeStatus: "completed",
    errorCode: "",
    errorMessage: ""
  });
  assert.equal(fake.task.status, "success");
  assert.equal(fake.task.errorCode, "");
  assert.equal(fake.task.errorMessage, "");
});

test("first native observation links an unlinked task and accepts source version zero exactly once", async t => {
  const fake = fakeModels(
    baseTask({
      status: "queued",
      sourceNamespace: "",
      sourceId: "",
      sourceVersion: 0
    })
  );
  t.after(() => fake.restore());
  const taskId = String(fake.task._id);
  const result = await projector.apply("core-job", {
    kind: "core.job",
    linkTaskId: taskId,
    sourceNamespace: "core-job",
    sourceId: "native-job-2",
    sourceVersion: 0,
    status: "running",
    nativeStatus: "running",
    title: "Linked job"
  });
  const duplicate = await projector.apply("core-job", {
    kind: "core.job",
    sourceNamespace: "core-job",
    sourceId: "native-job-2",
    sourceVersion: 0,
    status: "running",
    nativeStatus: "running",
    title: "Linked job",
    stage: "must-not-overwrite"
  });

  assert.equal(result.applied, true);
  assert.equal(duplicate.stale, true);
  assert.equal(fake.task.sourceNamespace, "core-job");
  assert.equal(fake.task.sourceId, "native-job-2");
  assert.equal(fake.task.sourceVersion, 0);
  assert.equal(fake.task.status, "running");
  assert.equal(fake.task.stage, "");
});

test("a failed first durable projection can retry while its linked source version is still pending", async t => {
  const fake = fakeModels(
    baseTask({
      status: "queued",
      sourceNamespace: "",
      sourceId: "",
      sourceVersion: 0
    })
  );
  t.after(() => fake.restore());
  const taskId = String(fake.task._id);
  const observation = {
    kind: "core.job",
    linkTaskId: taskId,
    sourceNamespace: "core-job",
    sourceId: "native-job-3",
    sourceVersion: 0,
    status: "running",
    nativeStatus: "running",
    durable: true,
    title: "Retryable linked job"
  };

  await assert.rejects(projector.apply("core-job", observation), error => error.code === "task_journal_unavailable");
  assert.equal(fake.task.sourceId, "native-job-3");
  assert.equal(fake.task.lastReconciledAt, null);

  const retried = await projector.apply("core-job", { ...observation, durable: false });
  assert.equal(retried.applied, true);
  assert.equal(fake.task.sourceVersion, 0);
  assert.equal(fake.task.status, "running");
  assert.ok(fake.task.lastReconciledAt instanceof Date);
});

test("a new progress sample can leave a previously indeterminate phase", async t => {
  const fake = fakeModels(baseTask({ status: "running" }));
  t.after(() => fake.restore());
  const registry = require("../../services/tasks/registry");
  await registry.update(fake.task._id, { progress: { completed: 3, total: 8 } });
  assert.equal(fake.task.progress, 37.5);
  assert.equal(fake.task.progressMode, "determinate");
  await registry.update(fake.task._id, { progress: { mode: "indeterminate", total: null } });
  assert.equal(fake.task.progress, null);
  await registry.update(fake.task._id, { progress: 42 });
  assert.equal(fake.task.progress, 42);
  assert.equal(fake.task.progressMode, "determinate");
});
