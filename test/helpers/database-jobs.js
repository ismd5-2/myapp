"use strict";
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const mongoose = require("mongoose");
const CoreJob = require("../../models/CoreJob");
const Job = require("../../models/DatabaseJob");
const User = require("../../models/User");
const Audit = require("../../models/AuditLog");
const queue = require("../../services/jobQueue");
const jobs = require("../../services/databaseJobs");

const uri = process.env.DB3_TEST_MONGO_URI;
const jobOptions = { skip: !uri && "needs disposable DB3 replica", timeout: 180000 };
async function connect(dbName) {
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
  assert.match(dbName, /^db3_ci_jobs_[a-z_]+$/);
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}
async function setup(t, suffix, models = []) {
  const db = await connect("db3_ci_jobs_" + suffix);
  t.after(async () => {
    await queue.drain();
    await db.dropDatabase();
    await mongoose.disconnect();
  });
  await db.dropDatabase();
  for (const model of [CoreJob, Job, User, Audit, ...models]) await model.createIndexes();
  const scope = { database: db.db.databaseName, collection: "records" };
  const col = db.db.collection(scope.collection);
  async function account(name, grants) {
    return User.create({
      username: name,
      name,
      email: name + "@example.invalid",
      passwordHash: "fixture",
      role: grants ? "user" : "admin",
      permissions: { admin: grants || [] }
    });
  }
  return { db, scope, col, account };
}
// Terminate the child after the first durable checkpoint. The parent only
// shortens the abandoned lease, then runs normal CoreJob recovery and claim.
async function crashAfterFirst(job) {
  const child = fork(__filename, [job.database], { silent: true, timeout: 60000 });
  let log = "";
  child.stdout.on("data", chunk => {
    log = (log + chunk).slice(-1000);
  });
  child.stderr.on("data", chunk => {
    log = (log + chunk).slice(-1000);
  });
  const [code] = await once(child, "exit");
  assert.equal(code, 77, log);
  const row = await jobs.get(job.id);
  assert.equal(row.status, "running");
  assert.ok(row.processed > 0 && (!row.total || row.processed < row.total));
  const expired = await CoreJob.updateOne(
    { _id: row.queueId, status: "running" },
    { $set: { leaseUntil: new Date(0) } }
  );
  assert.equal(expired.modifiedCount, 1);
  return row;
}
async function drain(job, expect, timeout = 90000) {
  await queue.init();
  try {
    const until = Date.now() + timeout;
    let row;
    do {
      await delay(50);
      row = await jobs.get(job.id);
      if (!["running", "queued"].includes(row.status)) break;
    } while (Date.now() < until);
    assert.equal(
      row.status,
      expect,
      JSON.stringify({ status: row.status, processed: row.processed, error: row.error })
    );
    return row;
  } finally {
    await queue.drain();
  }
}
async function worker() {
  await connect(process.argv[2]);
  require("../../services/databaseBatches");
  require("../../services/databaseStreams");
  const tasks = require("../../services/systemTasks");
  const start = tasks.start;
  tasks.start = async options => {
    const task = await start(options);
    const update = task.update;
    task.update = async (...args) => {
      await update(...args);
      if (args[0].completed > 0) process.exit(77);
    };
    return task;
  };
  await queue.init();
  setTimeout(() => process.exit(70), 55000);
}
if (require.main === module)
  worker().catch(error => {
    console.error(error);
    process.exit(1);
  });
module.exports = { setup, jobOptions, drain, crashAfterFirst };
