const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const webhooks = require("../../services/webhooks");
const http = require("../../services/cronHttp");
const permissions = require("../../services/permissionEngine");
const valid = { name: "Order receiver", url: "https://receiver.example.com/hooks", events: ["order.created"] };
test("webhook validates endpoints, event subscriptions and execution bounds", () => {
  assert.deepEqual(webhooks.normalize(valid), { ...valid, enabled: true, timeoutSeconds: 10, maxAttempts: 5 });
  for (const update of [
    { url: "http://localhost/hook" },
    { url: "http://127.0.0.1/hook" },
    { url: "https://user:pass@example.com" },
    { url: "ftp://example.com" },
    { url: "https://example.com?token=secret" },
    { url: "https://example.com/#x" },
    { events: [] },
    { events: ["*"] },
    { events: ["a"] },
    { timeoutSeconds: 31 },
    { maxAttempts: 11 },
    { enabled: "false" },
    { name: " " }
  ])
    assert.throws(() => webhooks.normalize({ ...valid, ...update }));
  assert.deepEqual(webhooks.normalize({ ...valid, events: ["order.created", "order.created"] }).events, [
    "order.created"
  ]);
});
test("HMAC signs exact timestamp and raw JSON body, and binds payload changes", () => {
  const body = '{"id":"event-1","data":{"name":"Quang"}}';
  const headers = webhooks.headers("test-secret", "delivery-1", 1700000000, body);
  assert.equal(headers["X-Webhook-Delivery"], "delivery-1");
  assert.equal(headers["X-Webhook-Timestamp"], "1700000000");
  assert.equal(
    headers["X-Webhook-Signature"],
    "sha256=" +
      crypto
        .createHmac("sha256", "test-secret")
        .update("1700000000." + body)
        .digest("hex")
  );
  assert.notEqual(
    headers["X-Webhook-Signature"],
    webhooks.headers("test-secret", "delivery-1", 1700000001, body)["X-Webhook-Signature"]
  );
  assert.notEqual(
    headers["X-Webhook-Signature"],
    webhooks.headers("test-secret", "delivery-1", 1700000000, body + " ")["X-Webhook-Signature"]
  );
});
test("callbacks use public-address validation and webhook-specific permissions", () => {
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "::1",
    "::ffff:127.0.0.1",
    "fd00::1"
  ])
    assert.equal(http.isPublicAddress(address), false, address);
  assert.equal(http.isPublicAddress("8.8.8.8"), true);
  const reader = { role: "user", permissions: { admin: ["webhooks.read"] } };
  assert.equal(permissions.can(reader, "webhooks.read"), true);
  assert.equal(permissions.can(reader, "webhooks.write"), false);
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/webhooks/deliveries", method: "GET" }),
    "webhooks.read"
  );
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/webhooks/abc/rotate", method: "POST" }),
    "webhooks.write"
  );
});
