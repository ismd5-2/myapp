const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const CronJob = require("../../models/CronJob");
const CronRun = require("../../models/CronRun");
const cron = require("../../services/cron");
const http = require("../../services/cronHttp");
const { until } = require("../helpers/core-client");
const uri = process.env.UI3_CRON_MONGO_URI || process.env.MONGO_URI || "";

test(
  "cron recovers interrupted leases without overlapping live runs or accepting stale completion",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:(?:27017|37099)\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async () => {
    await mongoose.connect(uri.replace(/app_ci$/, "app_ci_core_cron"));
    await mongoose.connection.dropDatabase();
    globalThis.configs = Object.freeze({ analytics_enabled: false });
    const originalHttp = http.runHttp;
    const calls = [];
    let deferred = false;
    http.runHttp = async () => {
      if (!deferred) return { statusCode: 200, response: "ok" };
      return new Promise(resolve => calls.push(resolve));
    };
    try {
      const create = (name, input = {}) =>
        CronJob.create({
          name,
          task: "http",
          enabled: false,
          schedule: { type: "interval", intervalSeconds: 60 },
          nextRunAt: new Date(Date.now() - 60_000),
          request: { url: "https://example.invalid", method: "GET" },
          ...input
        });
      const interrupted = await create("Interrupted", {
        lastStatus: "running",
        runId: "dead",
        runOwner: "dead-process",
        runStartedAt: new Date(Date.now() - 300_000),
        leaseExpiresAt: new Date(Date.now() - 1000)
      });
      const legacy = await create("Legacy", { lastStatus: "running" });
      await CronJob.collection.updateOne({ _id: legacy._id }, { $set: { updatedAt: new Date(Date.now() - 300_000) } });
      const live = await create("Another process", {
        enabled: true,
        lastStatus: "running",
        runId: "live",
        runOwner: "other-process",
        leaseExpiresAt: new Date(Date.now() + 300_000)
      });
      await cron.init();
      assert.equal((await CronJob.findById(interrupted._id)).lastStatus, "failed");
      assert.equal((await CronJob.findById(legacy._id)).lastStatus, "failed");
      assert.equal((await CronJob.findById(live._id)).runId, "live");
      assert.equal(await cron.execute(live), null, "live foreign lease cannot be stolen");
      assert.equal((await cron.execute(interrupted)).lastStatus, "success");
      assert.equal((await cron.execute(legacy)).lastStatus, "success");
      assert.equal(await CronRun.countDocuments({ job: interrupted._id, status: "interrupted" }), 1);
      deferred = true;
      const overlapping = await create("Overlap");
      const first = cron.execute(overlapping);
      await until(() => calls.length === 1);
      assert.equal(await cron.execute(overlapping), null);
      calls.shift()({ statusCode: 201, response: "first" });
      assert.equal((await first).lastHttpStatus, 201);
      assert.equal(await CronRun.countDocuments({ job: overlapping._id }), 1);
      assert.equal(
        await cron.execute(overlapping, { scheduled: true }),
        null,
        "stale scheduler snapshot cannot rerun a completed job"
      );

      const stolen = await create("Stale owner");
      const oldRun = cron.execute(stolen);
      await until(() => calls.length === 1);
      const oldRelease = calls.shift();
      await CronJob.updateOne({ _id: stolen._id }, { $set: { leaseExpiresAt: new Date(Date.now() - 1000) } });
      await cron.recoverExpired();
      const replacement = cron.execute(stolen);
      await until(() => calls.length === 1);
      const replacementId = (await CronJob.findById(stolen._id)).runId;
      oldRelease({ statusCode: 202, response: "stale" });
      assert.equal(await oldRun, null);
      assert.equal((await CronJob.findById(stolen._id)).runId, replacementId);
      assert.equal((await CronJob.findById(stolen._id)).lastStatus, "running");
      calls.shift()({ statusCode: 203, response: "replacement" });
      assert.equal((await replacement).lastHttpStatus, 203);
      assert.equal(await CronRun.countDocuments({ job: stolen._id, status: "success" }), 1);

      const heartbeating = await create("Heartbeat");
      const heartbeatRun = cron.execute(heartbeating);
      await until(() => calls.length === 1);
      const originalLease = (await CronJob.findById(heartbeating._id)).leaseExpiresAt.getTime();
      await until(
        async () => (await CronJob.findById(heartbeating._id)).leaseExpiresAt.getTime() > originalLease,
        25_000
      );
      const stop = cron.stop({ timeoutMs: 1000 });
      let drained = false;
      stop.then(() => {
        drained = true;
      });
      await new Promise(resolve => setTimeout(resolve, 50));
      assert.equal(drained, false, "shutdown waits for its running job");
      calls.shift()({ statusCode: 204, response: "done" });
      await stop;
      assert.equal((await heartbeatRun).lastStatus, "success");
      assert.equal(await cron.execute(heartbeating), null, "stopped scheduler starts no new runs");
      await cron.init();
      const bounded = await create("Bounded drain");
      const unfinished = cron.execute(bounded);
      await until(() => calls.length === 1);
      await cron.stop({ timeoutMs: 20 });
      assert.equal(
        (await CronJob.findById(bounded._id)).lastStatus,
        "running",
        "timed-out shutdown leaves its lease for recovery"
      );
      calls.shift()({ statusCode: 200, response: "late finish" });
      await unfinished;
    } finally {
      for (const resolve of calls) resolve({ statusCode: 200, response: "cleanup" });
      await cron.stop();
      http.runHttp = originalHttp;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
