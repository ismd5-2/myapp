"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const notifications = require("../../services/tasks/notifications");

test("notification preview is a fixed no-delivery sample and does not mutate its template", () => {
  const sample = notifications.preview();
  assert.deepEqual(sample, {
    previewOnly: true,
    sent: false,
    deliveryAvailable: false,
    providerConfigured: false,
    eventType: "task.failed",
    kind: "backup.restore.database",
    status: "failed"
  });
  sample.status = "success";
  assert.equal(notifications.preview().status, "failed");
});
