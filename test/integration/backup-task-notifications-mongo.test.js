"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");

const uri = process.env.UI3_BACKUP_MONGO_URI;

test(
  "Task Center delivers one authorized in-app result and keeps links subject to current permissions",
  {
    skip: !uri && "requires disposable MongoDB"
  },
  async t => {
    assert.match(uri, /^mongodb:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//);
    process.env.BACKUP_ROOT = await fs.mkdtemp(path.join(os.tmpdir(), "task-notice-"));
    process.env.BACKUP_ENCRYPTION_KEY = "12".repeat(32);
    const User = require("../../models/User");
    const Notification = require("../../models/Notification");
    const Receipt = require("../../models/TaskNotificationReceipt");
    const Audit = require("../../models/AuditLog");
    const Task = require("../../models/SystemTask");
    const control = require("../../services/backupControl");
    const settings = require("../../services/tasks/settings");
    const notifications = require("../../services/tasks/notifications");
    const inbox = require("../../services/notification");
    const reads = require("../../services/tasks/readModel");
    const reconcile = require("../../services/tasks/reconcile");
    const recovery = require("../../services/tasks/adapters/backupHost");
    const updates = require("../../services/tasks/adapters/updates");
    const projector = require("../../services/tasks/projector");
    const realtime = require("../../services/realtime");
    const REPO_ID = 10142;
    t.mock.method(realtime, "emit", async () => {});
    await mongoose.connect(uri, { dbName: "app_ci_task_notice_" + process.pid, serverSelectionTimeoutMS: 5000 });
    t.after(async () => {
      await reconcile.stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(process.env.BACKUP_ROOT, { recursive: true, force: true });
    });
    await reconcile.init({ runOnStart: false });

    const requester = await User.create({
      email: "requester@example.test",
      username: "notice-requester",
      name: "Requester",
      passwordHash: "unused",
      role: "moderator",
      permissions: { admin: ["tasks.read", "backups.read", "updates.read"] }
    });
    const outsider = await User.create({
      email: "outsider@example.test",
      username: "notice-outsider",
      name: "Outsider",
      passwordHash: "unused",
      role: "admin"
    });
    const backupId = "2026-12-01T01-00-00-000Z";
    async function journal(jobId, at, { signature, actor = requester.id, status = "success" } = {}) {
      const request = { id: jobId, backupId, scope: "database", actor };
      await control.atomic(path.join(control.root(), "requests", jobId + ".json"), {
        request,
        signature: signature ?? control.mac(JSON.stringify(request))
      });
      await control.atomic(path.join(control.root(), "jobs", jobId + ".json"), {
        backupId,
        scope: "database",
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
        status
      });
    }

    assert.equal((await settings.get()).notificationsEnabled, false);
    const old = "01".repeat(16);
    await journal(old, new Date(Date.now() - 120000));
    const firstEnable = await settings.update({ notificationsEnabled: true });
    assert.equal(firstEnable.notificationsEnabled, true);
    const retry = await settings.update({ notificationsEnabled: true });
    assert.deepEqual(retry.notificationsEnabledAt, firstEnable.notificationsEnabledAt);
    await journal("02".repeat(16), new Date(), { signature: "0".repeat(64), actor: outsider.id });
    const jobId = "03".repeat(16);
    await journal(jobId, new Date());
    for (const attempt of [1, 2]) {
      const scan = await reconcile.reconcileAdapter(recovery);
      assert.equal(scan.available, true, JSON.stringify({ attempt, scan }));
    }
    const job = await Task.findOne({ sourceNamespace: "backup-host", sourceId: jobId }).lean();
    const list = () => inbox.inbox(requester.id, "vi", { unread: "1" }, requester);
    const result = await list();
    assert.equal(result.unread, 1);
    assert.equal(result.items[0].title, "Khôi phục thành công");
    assert.equal(result.items[0].data.url, "/admin?tab=tasks&task=" + job._id);
    assert.equal((await reads.get({ user: requester, id: job._id })).task.id, String(job._id));
    assert.equal((await inbox.inbox(outsider.id, "en", {}, outsider)).unread, 0);

    const ready = {
      repository: "fixture/myapp",
      repositoryId: REPO_ID,
      runId: 42,
      attempt: 1,
      sha: "a".repeat(40),
      correlation: "b".repeat(24),
      source: "admin",
      status: "completed",
      conclusion: "success",
      outcome: "deployed",
      updatedAt: new Date().toISOString()
    };
    const pending = updates.map(ready);
    assert.equal(pending.status, "blocked");
    assert.equal(pending.outcome, "success_unverified");
    const waiting = await projector.apply(updates.id, pending);
    const deploy = updates.map({
      ...ready,
      host: {
        version: 1,
        environment: "production",
        repository: ready.repository,
        repositoryId: ready.repositoryId,
        runId: ready.runId,
        attempt: ready.attempt,
        sha: ready.sha,
        targetSha: ready.sha,
        baselineSha: "d".repeat(40),
        phase: "deployed",
        observedAt: ready.updatedAt,
        deploymentPerformed: true,
        runtime: { state: "VERIFIED", deployedSha: ready.sha, image: "sha256:" + "c".repeat(64) }
      }
    });
    const dispatched = await projector.apply(updates.id, deploy);
    assert.equal(dispatched.task.status, "success");
    assert.equal(String(dispatched.task._id), String(waiting.task._id));
    await notifications.deliver(updates.id, dispatched.task, deploy, firstEnable, () => {});
    assert.equal(await Notification.countDocuments(), 1);
    await Audit.create({
      actor: requester.id,
      resource: "system",
      action: "system.deploy_requested",
      target: ready.sha,
      metadata: { started: true, correlationId: ready.correlation }
    });
    await notifications.deliver(updates.id, waiting.task, pending, firstEnable, () => {});
    assert.equal(await Notification.countDocuments(), 1);
    await Promise.all(
      [1, 2].map(() => notifications.deliver(updates.id, dispatched.task, deploy, firstEnable, () => {}))
    );
    assert.equal(await Notification.countDocuments(), 2);
    assert.equal((await inbox.inbox(requester.id, "en", {}, requester)).items[0].title, "Deployment succeeded");
    assert.equal(realtime.emit.mock.calls.filter(({ arguments: args }) => args[1] === "notification:new").length, 2);
    for (const { arguments: args } of realtime.emit.mock.calls.filter(
      call => call.arguments[1] === "notification:new"
    )) {
      assert.deepEqual(args, [realtime.userChannel(requester.id), "notification:new", {}]);
    }

    requester.permissions.admin = ["tasks.read", "updates.read"];
    await requester.save();
    assert.equal((await list()).unread, 1);
    assert.equal(await inbox.markRead(requester.id, result.items[0].id, requester), null);
    await assert.rejects(reads.get({ user: requester, id: job._id }), { statusCode: 404 });
    await inbox.markAllRead(requester.id, requester);
    assert.equal((await list()).unread, 0);
    assert.equal((await list()).items.length, 0);

    requester.permissions.admin.push("backups.read");
    requester.set("settings.notificationPreferences.system.inApp", false);
    await requester.save();
    await journal("04".repeat(16), new Date());
    await reconcile.reconcileAdapter(recovery);
    assert.equal(await Notification.countDocuments(), 2);
    assert.equal(await Receipt.countDocuments(), 2);
    // A business-data restore can rewind the inbox without rewinding Task Center's receipts.
    await Notification.deleteOne({ _id: result.items[0].id });
    requester.set("settings.notificationPreferences.system.inApp", true);
    await requester.save();
    await Notification.deleteOne({ taskScope: "update" });
    await notifications.deliver(updates.id, dispatched.task, deploy, firstEnable, () => {});
    await reconcile.reconcileAdapter(recovery);
    assert.equal(await Notification.exists({ dedupeKey: `task:backup-host:${jobId}:success` }), null);
    assert.equal(await Notification.exists({ taskScope: "update" }), null);
    const disabled = await settings.update({ notificationsEnabled: false });
    assert.equal(disabled.notificationsEnabledAt, null);
  }
);
