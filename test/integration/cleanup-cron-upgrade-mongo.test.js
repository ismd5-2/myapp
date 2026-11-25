"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { until, httpClient } = require("../helpers/core-client");
const retention = require("../../services/retention");
const execution = require("../../services/retentionExecution");
const config = require("../../services/config");
const tasks = require("../../services/systemTasks");
const cron = require("../../services/cron");
const CronJob = require("../../models/CronJob");
const CronRun = require("../../models/CronRun");
const Run = require("../../models/RetentionRun");
const SystemTask = require("../../models/SystemTask");
const CoreEvent = require("../../models/CoreEvent");
const SystemLog = require("../../models/SystemLog");
const Lock = require("../../models/OperationLock");
const User = require("../../models/User");
const createApp = require("../../app");
const services = require("../../services");
test(
  "cleanup and Cron preserve active data, proof identity and concurrent execution",
  { skip: !process.env.CLEANUP_MONGO_URI, timeout: 120000 },
  async t => {
    const uri = process.env.CLEANUP_MONGO_URI;
    const labFixture = uri === "mongodb://127.0.0.1:37186/trash_ci?directConnection=true&replicaSet=qit-ci-pr328-rs";
    assert.ok(uri === "mongodb://127.0.0.1:37099/app_ci" || labFixture, "requires designated CI fixture");
    await mongoose.connect(uri, { dbName: "app_ci_cleanup_cron_upgrade" });
    let server;
    try {
      if (labFixture)
        assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, "qit-ci-pr328-rs");
      await mongoose.connection.dropDatabase();
      await Promise.all([Lock.init(), Run.init(), CronJob.init(), CronRun.init()]);
      await require("../../migrations/20261112_002_cleanup_cron").up({ db: mongoose.connection.db });
      await require("../../migrations/20261112_002_cleanup_cron").up({ db: mongoose.connection.db });
      const old = new Date(Date.now() - 180 * 86400000);
      const actor = await User.create({
        name: "cleanup-admin",
        username: "cleanup-admin",
        email: "cleanup-admin@example.invalid",
        role: "admin",
        passwordHash: "unused"
      });
      const req = { user: actor, get: () => "cleanup-fixture", ip: "127.0.0.1" };
      await config.load();
      await t.test("terminal tasks use finishedAt and active work is retained", async () => {
        await SystemTask.collection.insertMany([
          {
            kind: "fixture",
            title: "active",
            status: "running",
            createdAt: old,
            finishedAt: old,
            leaseUntil: new Date(Date.now() + 120000)
          },
          { kind: "fixture", title: "completed", status: "success", createdAt: old, finishedAt: old },
          { kind: "fixture", title: "recent completion", status: "success", createdAt: old, finishedAt: new Date() }
        ]);
        const preview = await execution.preview(req, "systemTasks");
        assert.equal(preview.candidateCount, 1);
        const result = await retention.run("systemTasks");
        assert.equal(result.deleted, 1);
        assert.equal(await SystemTask.countDocuments({ title: "active" }), 1);
        assert.equal(await SystemTask.countDocuments({ title: "recent completion" }), 1);
      });
      await t.test("pending core events survive the shared estimate/delete predicate", async () => {
        await CoreEvent.collection.insertMany([
          { name: "pending", createdAt: old, webhookPending: true },
          { name: "done", createdAt: old, webhookPending: false }
        ]);
        assert.equal((await execution.preview(req, "coreEvents")).candidateCount, 1);
        assert.equal((await retention.run("coreEvents")).deleted, 1);
        assert.equal(await CoreEvent.countDocuments({ name: "pending" }), 1);
      });
      await t.test("bounded deletion stops between batches after lease loss", async () => {
        await SystemLog.collection.insertMany(
          Array.from({ length: 1100 }, () => ({ level: "warn", message: "fixture", time: old }))
        );
        let checks = 0;
        await assert.rejects(
          () =>
            execution.remove(SystemLog, { time: { $lt: new Date() } }, () => {
              if (++checks > 2) throw new Error("lost");
            }),
          /lost/
        );
        assert.equal(await SystemLog.countDocuments(), 600);
        const result = await retention.run("systemLogs");
        assert.equal(result.deleted, 600);
        assert.equal(result.remaining, 0);
      });
      await t.test("shared resource and backup leases block cleanup without mutation", async () => {
        const lock = require("../../services/operationLock");
        await lock.run(
          "fixture",
          async () => {
            await assert.rejects(() => retention.run("systemLogs"), { statusCode: 409 });
          },
          { key: "retention:systemLogs" }
        );
        await lock.run("fixture", async () => {
          await assert.rejects(() => retention.run("systemLogs"), { statusCode: 409 });
        });
      });
      await t.test("preview owner, expiry and policy revision reject stale requests", async () => {
        const preview = await execution.preview(req, "systemLogs");
        await assert.rejects(
          () => execution.enqueue({ ...req, user: { _id: new mongoose.Types.ObjectId() } }, "systemLogs", preview.id),
          { statusCode: 404 }
        );
        await Run.updateOne({ _id: preview.id }, { $set: { expiresAt: old } });
        await assert.rejects(() => execution.enqueue(req, "systemLogs", preview.id), { statusCode: 409 });
        const next = await execution.preview(req, "systemLogs");
        await retention.save("systemLogs", 91);
        await retention.save("systemLogs", 90);
        await assert.rejects(() => execution.enqueue(req, "systemLogs", next.id), { statusCode: 409 });
        await assert.rejects(() => retention.save("systemLogs", 20, { expectedDays: 91 }), { statusCode: 409 });
      });
      await t.test("audit failure leaves cleanup preview unclaimed and data untouched", async () => {
        const preview = await execution.preview(req, "systemLogs");
        const original = services.audit.record;
        services.audit.record = async () => null;
        try {
          await assert.rejects(() => execution.enqueue(req, "systemLogs", preview.id), { statusCode: 503 });
          assert.equal((await Run.findById(preview.id)).status, "preview");
        } finally {
          services.audit.record = original;
        }
      });
      await t.test("replayed manual proof creates one SystemTask and fixed-cutoff cleanup", async () => {
        await SystemLog.create({ level: "warn", message: "old", time: old });
        const preview = await execution.preview(req, "systemLogs");
        const first = await execution.enqueue(req, "systemLogs", preview.id);
        const repeat = await execution.enqueue(req, "systemLogs", preview.id);
        assert.equal(first.id, repeat.id);
        await until(async () => (await Run.findById(first.id)).status === "success");
        assert.equal(await SystemTask.countDocuments({ "metadata.runId": first.id }), 1);
        assert.equal(await SystemLog.countDocuments({ message: "old" }), 0);
      });
      await t.test("queued interrupted proof becomes failed and cannot replay", async () => {
        const row = await Run.create({ key: "audit", actor: actor._id, status: "queued", days: 90, before: old });
        await Run.collection.updateOne({ _id: row._id }, { $set: { updatedAt: old } });
        await execution.recoverExpired();
        assert.equal((await Run.findById(row._id)).status, "failed");
        assert.equal((await execution.enqueue(req, "audit", String(row._id))).status, "failed");
      });
      let release;
      t.mock.method(
        require("../../services/cronHttp"),
        "runHttp",
        () =>
          new Promise(resolve => {
            release = resolve;
          })
      );
      const job = await CronJob.create({
        name: "fixture cron",
        task: "http",
        enabled: true,
        nextRunAt: new Date(Date.now() + 3600000),
        schedule: { type: "interval", intervalSeconds: 3600 },
        request: { url: "https://example.com" }
      });
      await t.test("manual Cron retains schedule and persists running evidence before effects", async () => {
        const next = job.nextRunAt.getTime();
        const running = cron.execute(job, { request: req });
        await until(() => !!release);
        const history = await CronRun.findOne({ job: job._id });
        assert.equal(history.status, "running");
        assert.equal(history.trigger, "manual");
        assert.ok(history.systemTaskId);
        assert.equal(await cron.execute(job), null);
        release({ statusCode: 200, response: "fixture" });
        await running;
        assert.equal((await CronJob.findById(job._id)).nextRunAt.getTime(), next);
        assert.equal((await CronRun.findById(history._id)).status, "success");
      });
      await t.test("background Cron accepts persisted identity before HTTP finishes", async () => {
        release = null;
        const asyncJob = await CronJob.create({
          name: "background",
          task: "http",
          enabled: false,
          request: { url: "https://example.com" }
        });
        const accepted = await cron.enqueue(asyncJob, { request: req });
        assert.equal(accepted.status, "running");
        assert.ok(accepted.taskId && accepted.runId);
        await until(() => !!release);
        assert.equal((await CronRun.findOne({ runId: accepted.runId })).status, "running");
        release({ statusCode: 200, response: "background fixture" });
        await until(async () => (await CronRun.findOne({ runId: accepted.runId })).status === "success");
      });
      await t.test("all four distributed capacity slots prevent a fifth execution", async () => {
        await until(() => cron.active() === 0);
        const ids = Array.from({ length: 4 }, (_, i) => "cron:capacity:" + i);
        await Lock.insertMany(
          ids.map(_id => ({ _id, owner: "capacity-fixture", expiresAt: new Date(Date.now() + 120000) }))
        );
        try {
          assert.equal(await cron.execute(job), null);
        } finally {
          await Lock.deleteMany({ _id: { $in: ids }, owner: "capacity-fixture" });
        }
      });
      await t.test("skip policy advances stale schedule without calling HTTP", async () => {
        const skipped = await CronJob.create({
          name: "skip",
          task: "http",
          enabled: true,
          nextRunAt: old,
          misfirePolicy: "skip",
          schedule: { type: "interval", intervalSeconds: 3600 }
        });
        await cron.tick();
        assert.ok((await CronJob.findById(skipped._id)).nextRunAt > new Date());
        assert.equal(await CronRun.countDocuments({ job: skipped._id }), 0);
      });
      await t.test("orphaned running history is marked unknown without replay", async () => {
        const row = await CronRun.create({
          job: job._id,
          jobName: job.name,
          task: "http",
          status: "running",
          runId: "orphan-history",
          startedAt: old
        });
        await cron.recoverExpired();
        assert.equal((await CronRun.findById(row._id)).status, "interrupted");
        await CronRun.deleteOne({ _id: row._id });
      });
      await t.test("expired HTTP lease records unknown interruption and advances without replay", async () => {
        const expired = await CronJob.create({
          name: "expired",
          task: "http",
          enabled: true,
          lastStatus: "running",
          runId: "fixture-expired",
          runStartedAt: old,
          leaseExpiresAt: old,
          nextRunAt: old,
          schedule: { type: "interval", intervalSeconds: 60 }
        });
        await cron.recoverExpired();
        assert.equal((await CronRun.findOne({ job: expired._id })).status, "interrupted");
        assert.ok((await CronJob.findById(expired._id)).nextRunAt > new Date());
      });
      await t.test("HTTP permissions, atomic archive and retained history", async () => {
        await config.setMany([
          { key: "setup_completed", value: true, type: "boolean" },
          { key: "analytics_enabled", value: false, type: "boolean" }
        ]);
        server = createApp().listen(0, "127.0.0.1");
        await new Promise(resolve => server.once("listening", resolve));
        const base = "http://127.0.0.1:" + server.address().port;
        const session = await services.auth.createSession(actor, { get: () => "fixture", ip: "127.0.0.1" });
        const client = await httpClient(base, session.token);
        const cronPath = "/api/admin/cron/" + job._id;
        await CronJob.updateOne({ _id: job._id }, { $set: { lastStatus: "running" } });
        assert.equal((await client.request(cronPath, "DELETE")).status, 409);
        const runningJob = await CronJob.collection.findOne({ _id: job._id });
        assert.equal(runningJob.lastStatus, "running");
        assert.equal(runningJob.enabled, true);
        assert.equal(runningJob._trash, undefined);
        assert.equal((await client.request("/api/admin/cron/" + new mongoose.Types.ObjectId(), "DELETE")).status, 404);
        await CronJob.updateOne({ _id: job._id }, { $set: { lastStatus: "success" } });
        assert.equal((await client.request(cronPath, "DELETE")).status, 200);
        assert.equal(await CronRun.countDocuments({ job: job._id }), 1);
        const archived = await CronJob.collection.findOne({ _id: job._id });
        assert.equal(archived.enabled, false);
        assert.equal(archived.nextRunAt, null);
        assert.ok(archived.archivedAt);
        assert.ok(archived._trash?.id);
        assert.equal((await client.request(cronPath, "PATCH", { archived: false, enabled: true })).status, 404);
        const restorePath = "/api/admin/core/trash/core.cron-jobs/" + archived._trash.id + "/restore";
        const restore = await client.request(restorePath, "POST", {});
        assert.equal(restore.status, 200, JSON.stringify(restore.payload));
        const restored = await CronJob.collection.findOne({ _id: job._id });
        assert.equal(restored.archivedAt, null);
        assert.equal(restored.enabled, false);
        assert.equal(restored.nextRunAt, null);
        assert.equal(restored._trash, undefined);
        assert.equal(await CronRun.countDocuments({ job: job._id }), 1);
        assert.equal((await client.request(restorePath, "POST", {})).status, 404);
        // System jobs keep the legacy disabled archive/restore path.
        const systemJob = await CronJob.create({
          name: "Protected backup",
          task: "backup",
          enabled: false,
          schedule: { type: "daily", time: "03:00" }
        });
        const systemPath = "/api/admin/cron/" + systemJob._id;
        assert.equal((await client.request(systemPath, "DELETE")).status, 200);
        const systemArchived = await CronJob.collection.findOne({ _id: systemJob._id });
        assert.ok(systemArchived.archivedAt);
        assert.equal(systemArchived._trash, undefined);
        assert.equal((await client.request(systemPath, "PATCH", { archived: false, enabled: false })).status, 200);
        const reader = await User.create({
          name: "reader",
          username: "reader",
          email: "reader@example.invalid",
          role: "user",
          passwordHash: "unused",
          permissions: { admin: ["retention.read", "cron.read"] }
        });
        const auth = await services.auth.createSession(reader, { get: () => "fixture", ip: "127.0.0.1" });
        const read = await httpClient(base, auth.token);
        assert.equal(
          (await read.request("/api/admin/cron/preview", "POST", { schedule: { type: "daily", time: "03:00" } }))
            .status,
          200
        );
        const plan = await read.request("/api/admin/core/retention/systemLogs/preview", "POST", {});
        assert.equal(plan.status, 200, JSON.stringify(plan.payload));
        assert.equal(
          (await read.request("/api/admin/core/retention/systemLogs/run", "POST", { previewId: plan.payload.data.id }))
            .status,
          403
        );
        assert.equal((await read.request("/api/admin/core/retention/systemLogs", "PUT", { days: 5 })).status, 403);
      });
    } finally {
      await tasks.stop();
      await cron.stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
