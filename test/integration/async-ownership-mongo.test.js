const test = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const path = require("node:path");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Job = require("../../models/CoreJob");
const Task = require("../../models/SystemTask");
const timer = require("../../services/addonTimer");
const Lock = require("../../models/OperationLock");
const uri = process.env.MONGO_URI || "";
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(work) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const value = await work();
    if (value) return value;
    await delay(40);
  }
  throw new Error("condition timeout");
}
function worker(dbUri) {
  const child = fork(path.join(__dirname, "../helpers/async-worker.js"), [], {
    env: { ...process.env, MONGO_URI: dbUri },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });
  const messages = [];
  child.on("message", message => messages.push(message));
  return {
    child,
    wait: type =>
      until(() => {
        const error = messages.find(item => item.type === "error");
        if (error) throw new Error(error.error);
        const index = messages.findIndex(item => item.type === type);
        return index < 0 ? null : messages.splice(index, 1)[0];
      })
  };
}
test(
  "R0 multi-process ownership, restart, crash recovery, stale completion and addon timer slots",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB",
    timeout: 60000
  },
  async () => {
    const dbUri = uri.replace(/app_ci$/, "app_ci_r0_ownership_" + crypto.randomUUID().replaceAll("-", ""));
    const children = [];
    await mongoose.connect(dbUri);
    await mongoose.connection.dropDatabase();
    await Job.init();
    await Task.init();
    await Lock.init();
    try {
      const a = worker(dbUri);
      children.push(a);
      await a.wait("ready");
      const job = await Job.create({ name: "r0.block", maxAttempts: 3 });
      const first = await a.wait("claimed");
      assert.equal(first.id, String(job._id));
      a.child.send("task");
      const ownedTask = await a.wait("task");
      const before = await Job.findById(job._id).lean();
      await delay(21000);
      const renewed = await Job.findById(job._id).lean();
      assert.equal(renewed.runToken, before.runToken);
      assert.ok(renewed.leaseUntil > before.leaseUntil);
      const b = worker(dbUri);
      children.push(b);
      await b.wait("ready");
      assert.equal((await Job.findById(job._id)).workerId, before.workerId);
      assert.equal((await Task.findById(ownedTask.id)).status, "running");
      // Recovery keeps the unverified outcome unknown and fences the old owner.
      await Task.updateOne({ _id: ownedTask.id }, { $set: { leaseUntil: new Date(0) } });
      b.child.send("recover");
      await b.wait("recovered");
      a.child.send("complete-task");
      assert.equal((await a.wait("task-result")).error, "async_lease_lost");
      const recoveredTask = await Task.findById(ownedTask.id).lean();
      assert.equal(recoveredTask.status, "unknown");
      assert.equal(recoveredTask.isTerminal, false);
      assert.equal(recoveredTask.stale, true);
      assert.equal(recoveredTask.errorCode, "worker_lease_expired");
      a.child.kill("SIGKILL");
      await Job.updateOne({ _id: job._id }, { $set: { leaseUntil: new Date(0) } });
      b.child.send("recover");
      await b.wait("recovered");
      const replay = await b.wait("claimed");
      assert.equal(replay.idempotencyKey, first.idempotencyKey);
      b.child.send("release");
      await until(async () => (await Job.findById(job._id)).status === "completed");
      assert.equal((await Job.findById(job._id)).attempts, 2);
      // Fence a still-running handler with a newer token; releasing it cannot change the new result.
      const stale = await Job.create({ name: "r0.block" });
      await b.wait("claimed");
      await Job.updateOne(
        { _id: stale._id },
        { $set: { runToken: "new-owner", status: "completed", result: "new-result" } }
      );
      b.child.send("release");
      await delay(100);
      assert.equal((await Job.findById(stale._id)).result, "new-result");
      let calls = 0,
        release;
      const slow = timer.run(
        "test:cron-1",
        5,
        async () => {
          calls++;
          await new Promise(resolve => {
            release = resolve;
          });
        },
        10000
      );
      await until(() => release);
      assert.equal(
        await timer.run(
          "test:cron-1",
          5,
          async () => {
            calls++;
          },
          10000
        ),
        false
      );
      assert.equal(
        await timer.run(
          "test:cron-1",
          5,
          async () => {
            calls++;
          },
          15000
        ),
        false
      );
      release();
      await slow;
      assert.equal(
        await timer.run(
          "test:cron-1",
          5,
          async () => {
            calls++;
          },
          10000
        ),
        false
      );
      assert.equal(
        await timer.run(
          "test:cron-1",
          5,
          async () => {
            calls++;
          },
          15000
        ),
        true
      );
      assert.equal(calls, 2);
      // Hung handler is aborted during shutdown and only its owner may release the job.
      const hanging = await Job.create({ name: "r0.block", maxAttempts: 2 });
      await b.wait("claimed");
      b.child.send("stop");
      await until(() => b.child.exitCode === 0);
      assert.equal((await Job.findById(hanging._id)).status, "retry");
      assert.equal((await Job.findById(hanging._id)).lastError, "worker_shutdown");
    } finally {
      children.forEach(item => {
        if (item.child.exitCode === null) item.child.kill("SIGKILL");
      });
      await timer.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
