"use strict";
const settings = require("./settings");
const redaction = require("./redaction");

// Deterministic sample only: the notification provider is not configured. This
// shape is intentionally separate from claim() and can never create a receipt.
const PREVIEW = Object.freeze({
  previewOnly: true,
  sent: false,
  deliveryAvailable: false,
  providerConfigured: false,
  eventType: "task.failed",
  kind: "core.job",
  status: "failed"
});

function preview() {
  return { ...PREVIEW };
}

async function claim({ eventType, channel = "in-app" } = {}) {
  const policy = await settings.get();
  if (!policy.notificationsEnabled) return { sent: false, muted: true, reason: "notifications_disabled" };
  // Do not create a receipt or report delivery: no channel provider is wired to
  // this v2 foundation. The setting rejects enabling delivery until a provider
  // adapter and dedupe/retry contract are implemented.
  return {
    sent: false,
    muted: true,
    reason: "task_notification_provider_unavailable",
    eventType: redaction.safeText(eventType, 60),
    channel: redaction.safeText(channel, 40)
  };
}
module.exports = { claim, preview };
