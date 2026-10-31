const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const CoreJob = require("../../models/CoreJob");
const queue = require("../../services/jobQueue");
const ids = require("../../services/apiIdempotency");

const uri = process.env.API3_TEST_MONGO_URI || "";
const isolated = uri === "mongodb://127.0.0.1:27017/app_ci_api3_20261031";

test(
  "API3 real Mongo: atomic concurrent dedupe, payload conflict, expired lease recovery and retry",
  {
    timeout: 45000,
    skip: !isolated && "requires isolated VPS2 app_ci_api3_20261031 MongoDB"
  },
  async () => {
    const run = "api3:" + crypto.randomUUID().replaceAll("-", "");
    const created = [];
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    try {
      assert.equal(mongoose.connection.db.databaseName, "app_ci_api3_20261031");
      await CoreJob.init();
      queue.register("api3.test", async () => ({ ok: true }));
      const key = run + ":request";
      const actor = new mongoose.Types.ObjectId();
      const options = { dedupeKey: key, createdBy: actor, maxAttempts: 3 };
      const jobs = await Promise.all(
        Array.from({ length: 12 }, () => queue.enqueue("api3.test", { amount: 100, options: { a: 1, b: 2 } }, options))
      );
      assert.equal(new Set(jobs.map(job => String(job._id))).size, 1);
      created.push(jobs[0]._id);
      assert.equal(await CoreJob.countDocuments({ dedupeKey: key }), 1);
      const replay = await queue.enqueue("api3.test", { options: { b: 2, a: 1 }, amount: 100 }, options);
      assert.equal(String(replay._id), String(jobs[0]._id));
      await assert.rejects(() => queue.enqueue("api3.test", { amount: 999 }, options), { statusCode: 409 });
      await assert.rejects(
        () =>
          queue.enqueue(
            "api3.test",
            { amount: 100, options: { a: 1, b: 2 } },
            { ...options, createdBy: new mongoose.Types.ObjectId() }
          ),
        { statusCode: 409 }
      );

      const extra = await CoreJob.create([
        {
          name: "api3.test",
          dedupeKey: run + ":expiring",
          status: "running",
          attempts: 1,
          maxAttempts: 3,
          leaseUntil: new Date(Date.now() - 1000),
          workerId: "gone",
          runToken: "old"
        },
        {
          name: "api3.test",
          dedupeKey: run + ":terminal",
          status: "running",
          attempts: 2,
          maxAttempts: 2,
          leaseUntil: new Date(Date.now() - 1000),
          workerId: "gone",
          runToken: "old"
        }
      ]);
      created.push(...extra.map(item => item._id));
      await queue.recoverExpired();
      const [retrying, terminal] = await Promise.all(extra.map(item => CoreJob.findById(item._id).lean()));
      assert.equal(retrying.status, "retry");
      assert.equal(terminal.status, "failed");
      assert.equal(retrying.runToken, "");
      assert.equal(retrying.leaseUntil, null);
      assert.equal(terminal.lastError, "worker_lease_expired");
      const retried = await queue.retry(terminal._id);
      assert.equal(retried.status, "queued");
      assert.equal(retried.attempts, 0);
      assert.equal(retried.runToken, "");
      assert.equal(retried.leaseUntil, null);
      const detail = await queue.detail(jobs[0]._id);
      assert.equal(detail.payload, undefined);
      assert.equal(detail.dedupeKey, undefined);
      assert.equal(detail.runToken, undefined);
      assert.equal(ids.scopedKey("api3.test", actor, "theStableKey20261031").includes("theStableKey20261031"), false);
    } finally {
      if (created.length && mongoose.connection.readyState === 1) await CoreJob.deleteMany({ _id: { $in: created } });
      await mongoose.disconnect();
    }
  }
);
