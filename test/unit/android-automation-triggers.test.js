"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  validateTrigger,
  verifyWebhook,
  nextInterval,
  MIN_INTERVAL_MS
} = require("../../services/androidAutomationTriggers");
const deviceId = "507f191e810c19729de860ea";
test("S5 accepts only bounded interval and webhook trigger policies", () => {
  assert.equal(
    validateTrigger({
      type: "interval",
      scriptId: "demo_script",
      deviceId,
      intervalMs: MIN_INTERVAL_MS,
      enabled: false
    }).intervalMs,
    MIN_INTERVAL_MS
  );
  assert.equal(validateTrigger({ type: "webhook", scriptId: "demo_script", deviceId, enabled: false }).type, "webhook");
  for (const bad of [
    { type: "interval", scriptId: "demo_script", deviceId, intervalMs: 1000, enabled: true },
    { type: "webhook", scriptId: "demo_script", deviceId, intervalMs: 1000, enabled: true },
    { type: "interval", scriptId: "demo_script", deviceId, intervalMs: MIN_INTERVAL_MS, enabled: true, shell: "id" }
  ])
    assert.throws(() => validateTrigger(bad), /INVALID_TRIGGER/);
});
test("S5 webhook HMAC uses exact raw bytes and rejects tampering", () => {
  const secret = "a".repeat(40),
    body = Buffer.from('{"event":"run"}');
  const signature = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyWebhook(secret, body, signature), true);
  assert.equal(verifyWebhook(secret, Buffer.from('{"event":"stop"}'), signature), false);
  assert.equal(verifyWebhook(secret, body, "sha256=deadbeef"), false);
  assert.equal(verifyWebhook("short", body, signature), false);
});
test("S5 interval skips missed ticks without replaying device actions", () => {
  assert.equal(nextInterval(4 * MIN_INTERVAL_MS, 0, MIN_INTERVAL_MS), 5 * MIN_INTERVAL_MS);
  assert.equal(nextInterval(0, MIN_INTERVAL_MS, MIN_INTERVAL_MS), MIN_INTERVAL_MS);
  assert.throws(() => nextInterval(0, 0, 100), /INVALID_TRIGGER/);
});
