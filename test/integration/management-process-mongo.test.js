const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { fork } = require("node:child_process");
const path = require("node:path");
const { until } = require("../helpers/core-client");
const uri = process.env.QUANGIT_MANAGEMENT_PROCESS_URI;
test(
  "Q2/Q3: actual worker restart after effect and two workers retain one operation across web restart",
  { skip: !uri, timeout: 120000 },
  async t => {
    assert.equal(uri, "mongodb://127.0.0.1:27177/app_ci_qmanagement_process");
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    const children = [];
    const start = async (role, extra = {}) => {
      const child = fork(path.resolve(__dirname, "../helpers/management-process.js"), [], {
        env: {
          ...process.env,
          MONGO_URI: uri,
          APP_PROCESS_ROLE: role,
          VPS_NODE_ID: "qit-process",
          MODULE_AUTO_RECOVERY_ENABLED: "false",
          PORT: "29931",
          HOST: "127.0.0.1",
          ...extra
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"]
      });
      children.push(child);
      let output = "";
      child.stdout.on("data", x => {
        output = (output + x).slice(-8000);
      });
      child.stderr.on("data", x => {
        output = (output + x).slice(-8000);
      });
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("bootstrap timeout: " + output)), 45000);
        child.once("message", () => {
          clearTimeout(timeout);
          resolve();
        });
        child.once("exit", code => {
          clearTimeout(timeout);
          reject(new Error("bootstrap exit " + code + ": " + output));
        });
      });
      return child;
    };
    const stop = async child => {
      if (child.exitCode !== null || child.signalCode) return;
      await new Promise(resolve => {
        child.once("exit", resolve);
        child.kill("SIGTERM");
      });
    };
    try {
      const first = await start("worker", { QIT_TEST_CRASH_AFTER_EFFECT: "true" });
      const Node = require("../../models/ManagementNode");
      const live = await Node.findOne({ role: "worker" }).lean();
      assert.ok(live);
      const Event = require("../../models/CoreEvent"),
        Job = require("../../models/CoreJob");
      const event = await Event.create({
        name: "management.restart_witness",
        jobDeliveries: require("../../services/eventDeliveries").snapshots([
          {
            jobName: "management.witness",
            ruleId: "restart",
            version: 1,
            target: "qit-process",
            sourceSha: process.env.RELEASE_SHA
          }
        ])
      });
      await require("../../services/eventDeliveries").dispatchOne();
      await until(
        async () => (await mongoose.connection.db.collection("managementwitnesses").countDocuments()) === 1,
        10000
      );
      await until(() => Boolean(first.signalCode), 10000);
      const job = await Job.findOne({ name: "management.witness" }).lean();
      assert.equal(job.status, "running");
      // Advance the dead owner's persisted lease rather than waiting two minutes.
      await Job.updateOne({ _id: job._id, runToken: job.runToken }, { $set: { leaseUntil: new Date(0) } });
      const web = await start("web");
      const [second, third] = await Promise.all([start("worker"), start("worker")]);
      await stop(web);
      await start("web");
      await until(async () => (await Job.findById(job._id)).status === "completed", 15000);
      assert.equal(await Job.countDocuments({ name: "management.witness" }), 1);
      assert.equal(await mongoose.connection.db.collection("managementwitnesses").countDocuments(), 1);
      assert.equal((await mongoose.connection.db.collection("managementwitnesses").findOne()).effects, 1);
      await until(async () => (await Event.findById(event._id)).jobDeliveries[0].status === "delivered", 15000);
      const delivery = (await Event.findById(event._id)).jobDeliveries[0];
      assert.equal(delivery.status, "delivered", JSON.stringify(delivery));
      await stop(second);
      await stop(third);
    } finally {
      for (const child of children) await stop(child);
      await require("../../services/eventDeliveries").stop();
      await require("../../services/jobQueue").drain({ timeoutMs: 1000 });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      t.diagnostic("remaining process resources: " + JSON.stringify(process.getActiveResourcesInfo()));
    }
  }
);
