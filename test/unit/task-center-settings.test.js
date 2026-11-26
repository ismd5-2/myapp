"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Model = require("../../models/TaskCenterSettings");
const settings = require("../../services/tasks/settings");

test("Task Center settings sanitize stored values and force notification, purge, and protection policies closed", async () => {
  const originalFindById = Model.findById;
  Model.findById = () => ({
    lean: async () => ({
      _id: "default",
      successRetentionDays: 999,
      failedRetentionDays: 365,
      criticalRetentionDays: -1,
      logRetentionDays: 0,
      protectActiveTasks: false,
      protectUnresolvedBlockedTasks: false,
      protectUnreconciledJournal: false,
      autoPurgeEnabled: true,
      notificationsEnabled: true,
      notificationCooldownSeconds: 86400,
      version: 0
    })
  });
  try {
    const value = await settings.get();
    assert.equal(value.successRetentionDays, 30);
    assert.equal(value.failedRetentionDays, 365);
    assert.equal(value.criticalRetentionDays, -1);
    assert.equal(value.logRetentionDays, 14);
    assert.equal(value.notificationCooldownSeconds, 900);
    assert.equal(value.protectActiveTasks, true);
    assert.equal(value.protectUnresolvedBlockedTasks, true);
    assert.equal(value.protectUnreconciledJournal, true);
    assert.equal(value.notificationsEnabled, false);
    assert.equal(value.autoPurgeEnabled, false);
    assert.equal(value.version, 1);
  } finally {
    Model.findById = originalFindById;
  }
});

test("Task Center refuses notification enablement, auto-purge, and disabling safety protections", async () => {
  await assert.rejects(settings.update({ notificationsEnabled: true }), error => {
    assert.equal(error.code, "task_notifications_not_configured");
    assert.equal(error.statusCode, 409);
    return true;
  });
  await assert.rejects(settings.update({ autoPurgeEnabled: true }), error => {
    assert.equal(error.code, "task_auto_purge_disabled_by_policy");
    assert.equal(error.statusCode, 409);
    return true;
  });
  await assert.rejects(settings.update({ protectActiveTasks: false }), error => {
    assert.equal(error.code, "task_safety_protection_required");
    assert.equal(error.statusCode, 409);
    return true;
  });
});

test("Task Center rejects retention and cooldown values outside the bounded allowlists", async () => {
  for (const input of [
    { successRetentionDays: 999 },
    { failedRetentionDays: 7 },
    { criticalRetentionDays: 30 },
    { logRetentionDays: 365 },
    { notificationCooldownSeconds: 0 },
    { notificationCooldownSeconds: 86400 },
    { unrecognizedSetting: true }
  ]) {
    await assert.rejects(settings.update(input), error => {
      assert.equal(error.statusCode, 400);
      return true;
    });
  }
});

test("Task Center persists bounded policy defaults without enabling delivery or weakening protections", async () => {
  const originalUpdate = Model.findByIdAndUpdate;
  let captured;
  Model.findByIdAndUpdate = (id, update, options) => {
    captured = { id, update, options };
    return {
      lean: async () => ({
        _id: id,
        ...update.$set,
        notificationsEnabled: true,
        autoPurgeEnabled: true,
        version: 2
      })
    };
  };
  try {
    const value = await settings.update({
      notificationsEnabled: false,
      notificationCooldownSeconds: 1800,
      successRetentionDays: 60,
      criticalRetentionDays: -1
    });
    assert.equal(captured.id, "default");
    assert.deepEqual(captured.update.$set, {
      notificationCooldownSeconds: 1800,
      successRetentionDays: 60,
      criticalRetentionDays: -1,
      protectActiveTasks: true,
      protectUnresolvedBlockedTasks: true,
      protectUnreconciledJournal: true
    });
    assert.equal(captured.options.upsert, true);
    assert.equal(value.notificationCooldownSeconds, 1800);
    assert.equal(value.successRetentionDays, 60);
    assert.equal(value.criticalRetentionDays, -1);
    assert.equal(value.notificationsEnabled, false);
    assert.equal(value.autoPurgeEnabled, false);
    assert.equal(value.protectActiveTasks, true);
    assert.equal(value.version, 2);
  } finally {
    Model.findByIdAndUpdate = originalUpdate;
  }
});
