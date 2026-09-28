const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { normalizeSubscription } = require("../../services/push");
function subscription(endpoint) {
  const key = crypto.createECDH("prime256v1");
  key.generateKeys();
  return {
    endpoint,
    keys: { p256dh: key.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") }
  };
}
test("push subscriptions accept provider HTTPS URLs and reject arbitrary destinations", () => {
  const valid = subscription("https://fcm.googleapis.com/fcm/send/test");
  assert.deepEqual(normalizeSubscription(valid), valid);
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/test",
    "https://127.0.0.1/test",
    "https://fcm.googleapis.com.evil.invalid/test",
    "https://example.com/test",
    "https://user:pass@fcm.googleapis.com/test",
    "https://fcm.googleapis.com:8443/test",
    "https://fcm.googleapis.com/test#fragment"
  ])
    assert.throws(
      () => normalizeSubscription({ ...valid, endpoint }),
      error => error.statusCode === 400
    );
  assert.throws(() => normalizeSubscription({ ...valid, keys: { auth: "bad", p256dh: valid.keys.p256dh } }));
});
