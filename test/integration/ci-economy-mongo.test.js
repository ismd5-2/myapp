"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const ci = require("../../services/ciEconomy");
const Metric = require("../../models/CiRunMetric");
const Task = require("../../models/SystemTask");
const Event = require("../../models/TaskEvent");
const adapter = require("../../services/tasks/adapters/githubActions");
const projector = require("../../services/tasks/projector");

test("isolated Mongo persists metrics and separate CI attempts, rejects stale observation", async () => {
  const uri = process.env.MONGO_URI;
  assert.match(uri || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(uri, { dbName: "app_ci_ci_economy", serverSelectionTimeoutMS: 5000 });
  try {
    await mongoose.connection.dropDatabase();
    await Promise.all([Metric.init(), Task.init(), Event.init()]);
    const now = new Date();
    const before = new Date(now - 120000).toISOString();
    const after = new Date(now - 60000).toISOString();
    const run = {
      id: 123456,
      attempt: 1,
      path: ".github/workflows/ci.yml",
      sha: "a".repeat(40),
      status: "in_progress",
      conclusion: null,
      createdAt: before,
      updatedAt: before,
      startedAt: before
    };
    const queued = await projector.apply(adapter.id, adapter.map(run), { correction: true });
    assert.equal(queued.task.status, "running");
    const completed = { ...run, status: "completed", conclusion: "failure", updatedAt: after };
    const failed = await projector.apply(adapter.id, adapter.map(completed), { correction: true });
    assert.equal(failed.task.status, "failed");
    await projector.apply(adapter.id, adapter.map(run), { correction: true });
    assert.equal((await Task.findById(queued.task._id)).status, "failed");
    await projector.apply(adapter.id, adapter.map({ ...run, attempt: 2 }), { correction: true });
    assert.equal(await Task.countDocuments({ kind: "github.workflow.run" }), 2);
    const sample = {
      run: completed,
      data: {
        jobs: [
          { id: 9, runner: "hosted", status: "completed", conclusion: "failure", startedAt: before, finishedAt: after }
        ],
        truncated: false
      }
    };
    await ci.recordMetrics([sample], Metric, now);
    await ci.recordMetrics([sample], Metric, now);
    assert.equal(await Metric.countDocuments(), 1);
    const month = await ci.monthMetrics(1000, Metric, now);
    assert.equal(month.observedAttempts, 1);
    assert.equal(month.hostedMinutes, 1);
    assert.equal(month.billingVerified, false);
    assert.ok((await Event.countDocuments({ taskId: queued.task._id })) >= 2);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
