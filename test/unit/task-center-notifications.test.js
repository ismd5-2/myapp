"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const settings = require("../../services/tasks/settings");
const notifications = require("../../services/tasks/notifications");

test("Task Center notification claims are muted while the fail-closed setting is off", async t => {
  t.mock.method(settings, "get", async () => ({ notificationsEnabled: false }));
  const result = await notifications.claim({ eventType: "task.failed" });
  assert.deepEqual(result, { sent: false, muted: true, reason: "notifications_disabled" });
});

test("Task Center never reports delivery even if a stored setting is unexpectedly enabled", async t => {
  t.mock.method(settings, "get", async () => ({ notificationsEnabled: true }));
  const result = await notifications.claim({ eventType: "token=unsafe-value", channel: "in-app" });
  assert.equal(result.sent, false);
  assert.equal(result.muted, true);
  assert.equal(result.reason, "task_notification_provider_unavailable");
  assert.equal(result.eventType, "token=[REDACTED]");
});

test("notification preview is a fixed no-delivery sample and does not mutate its template", () => {
  const sample = notifications.preview();
  assert.deepEqual(sample, {
    previewOnly: true,
    sent: false,
    deliveryAvailable: false,
    providerConfigured: false,
    eventType: "task.failed",
    kind: "core.job",
    status: "failed"
  });
  sample.status = "success";
  assert.equal(notifications.preview().status, "failed");
});
