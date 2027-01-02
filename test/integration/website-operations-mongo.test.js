"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const versions = require("../../services/websiteRevisions");
const delivery = require("../../services/websiteDelivery");
const metrics = require("../../services/websiteMetrics");
const config = require("../../services/config");
const site = require("../../services/siteSettings");
const User = require("../../models/User");
const Notice = require("../../models/Notification");
const Job = require("../../models/CoreJob");
const uri = process.env.MONGO_URI;

test(
  "Website operations on a disposable replica",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci replica"
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_website_operations" });
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await mongoose.connection.dropDatabase();
    await Promise.all(
      [
        User,
        Notice,
        Job,
        require("../../models/Config"),
        require("../../models/AuditLog"),
        mongoose.model("WebsiteVersion"),
        mongoose.model("WebsiteDelivery")
      ].map(Model => Model.init())
    );
    await config.load();
    const [actor, first, second] = await User.create(
      ["admin", "user", "user"].map((role, i) => ({
        name: "Fixture " + i,
        email: "fixture" + i + "@example.invalid",
        role,
        passwordHash: "fixture"
      }))
    );
    await t.test("only one writer wins and independent groups can commit and restore", async () => {
      const baseline = versions.revisions(),
        old = site.get();
      const edit = (scope, body, websiteRevision = baseline[scope]) =>
        versions.guard({ user: actor, body: { ...body, websiteRevision } }, scope, tx => site.update(body, tx));
      const writes = await Promise.allSettled([
        edit("general", { appName: "First" }),
        edit("general", { appName: "Second" })
      ]);
      assert.equal(writes.filter(x => x.status === "fulfilled").length, 1);
      assert.equal(writes.find(x => x.status === "rejected").reason.statusCode, 409);
      const winner = site.get().appName;
      assert.ok(["First", "Second"].includes(winner));
      const [change] = await versions.list();
      const { previous, changed } = await versions.read(String(change._id));
      assert.equal(previous.appName, old.appName);
      assert.deepEqual(changed, ["appName"]);
      assert.doesNotMatch(JSON.stringify(previous), /password|secret|token|smtp|loginMethods/i);
      await edit("announcement", { announcementTitle: "Maintenance", announcementContent: "Update" });
      assert.equal(site.get().announcement.title, "Maintenance");
      assert.equal(site.get().appName, winner);
      await edit("general", { appName: previous.appName }, versions.revisions().general);
      assert.equal(site.get().appName, old.appName);
      assert.equal(site.get().announcement.title, "Maintenance");
    });
    await t.test("delivery is durable, idempotent and recipients are rechecked", async () => {
      const group = await delivery.audience(actor, "user");
      assert.equal(group.total, 2);
      const body = { role: "user", stamp: group.stamp, requestId: randomUUID(), title: "Fixture", message: "Group" };
      const req = { user: actor, body };
      await assert.rejects(delivery.submit({ ...req, body: { ...body, stamp: "stale" } }), { statusCode: 409 });
      const queued = await delivery.submit(req);
      assert.equal((await delivery.submit(req)).id, queued.id);
      await assert.rejects(delivery.submit({ ...req, body: { ...body, title: "Changed" } }), { statusCode: 409 });
      const jobs = await Job.find({ name: delivery.kind }).lean();
      assert.equal(jobs.length, 1);
      await User.updateOne({ _id: second._id }, { $set: { status: "disabled" } });
      const lease = { assertLease() {}, attempt: 1, maxAttempts: 3 };
      await delivery.run(jobs[0].payload, lease);
      await delivery.run(jobs[0].payload, lease);
      assert.equal(await Notice.countDocuments({ user: first._id }), 1);
      assert.equal(await Notice.countDocuments({ user: second._id }), 0);
      const [result] = await delivery.list(actor._id);
      assert.equal(result.status, "completed");
      assert.equal(result.skipped, 1);
      const single = { userId: String(first._id), requestId: randomUUID(), title: "Fixture", message: "Single" };
      const scheduled = await delivery.submit({
        user: actor,
        body: { ...single, runAt: new Date(Date.now() + 60000).toISOString() }
      });
      const queue = require("../../services/jobQueue");
      const scheduledJob = await Job.findOne({ "payload.id": scheduled.id });
      await queue.cancel(scheduledJob._id);
      const retried = await queue.retry(scheduledJob._id);
      assert.ok(retried.runAt >= new Date(scheduled.runAt));
      await delivery.run({ id: scheduled.id, offset: 0 }, lease);
      await delivery.cancel({ user: actor, params: { id: scheduled.id } });
      assert.equal((await delivery.list(actor._id))[0].status, "cancelled");
      const last = await delivery.submit({ user: actor, body: { ...single, requestId: randomUUID() } });
      await User.updateOne({ _id: actor._id }, { $set: { role: "user" } });
      await delivery.run({ id: last.id, offset: 0 }, lease);
      assert.equal((await delivery.list(actor._id))[0].status, "failed");
      assert.equal(await Notice.countDocuments(), 1);
    });
    await t.test("NotifyVN resumes after an out-of-order insert without duplicates", async t => {
      const feed = require("../../services/notifyVn");
      const send = message => feed.send(first._id, "API", "fixture", { eventId: randomUUID(), message });
      const initial = await feed.snapshot(first, "vi", "init");
      const started = Promise.withResolvers(),
        release = Promise.withResolvers();
      const original = Notice.findOneAndUpdate;
      t.mock.method(Notice, "findOneAndUpdate", async function (...args) {
        if (args[1]?.$setOnInsert?.message === "A") {
          started.resolve();
          await release.promise;
        }
        return original.apply(this, args);
      });
      const a = send("A");
      try {
        await Promise.race([started.promise, a]);
        await send("B");
        const page = await feed.snapshot(first, "vi", initial.cursor);
        assert.deepEqual(
          page.items.map(item => item.message),
          ["B"]
        );
        release.resolve();
        await a;
        const next = await feed.snapshot(first, "vi", page.cursor);
        assert.deepEqual(
          next.items.map(item => item.message),
          ["A"]
        );
        assert.deepEqual((await feed.snapshot(first, "vi", next.cursor)).items, []);
      } finally {
        release.resolve();
        await a;
      }
    });
    await t.test("consent, duplicate install reports and error rate windows", async () => {
      const body = { eventId: randomUUID() };
      await metrics.installed({ body });
      assert.equal((await metrics.installs()).total, 0);
      for (let i = 0; i < 2; i++) await metrics.installed({ body, cookies: { qit_cookie_consent: "v1_analytics" } });
      assert.equal((await metrics.installs()).total, 1);
      await require("../../models/Visit").collection.insertMany(
        Array.from({ length: 12 }, (_, i) => ({
          statusCode: 404,
          createdAt: new Date(Date.now() - (i < 10 ? 0 : 600000))
        }))
      );
      const [error] = (await metrics.errors()).items;
      assert.equal(error.total, 12);
      assert.equal(error.recent, 10);
      assert.equal(error.spike, true);
      await config.set("analytics_enabled", false, "boolean");
      assert.equal((await metrics.installs()).enabled, false);
      assert.deepEqual((await metrics.errors()).items, []);
    });
  }
);
