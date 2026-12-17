const test = require("node:test");
const assert = require("node:assert/strict");
const webhooks = require("../../services/webhooks");
const http = require("../../services/cronHttp");
const secretCrypto = require("../../services/secretCrypto");
const Delivery = require("../../models/WebhookDelivery");
const Endpoint = require("../../models/WebhookEndpoint");
const oid = "000000000000000000000123";

test("API3 webhook attempt fence sends only once per claim and retains receiver dedupe id", async t => {
  const original = {
    find: Delivery.findById,
    claim: Delivery.findOneAndUpdate,
    update: Delivery.updateOne,
    endpoint: Endpoint.findById,
    send: http.runHttp,
    decrypt: secretCrypto.decrypt
  };
  const delivery = {
    _id: oid,
    endpoint: oid,
    status: "queued",
    attempts: 0,
    url: "https://receiver.example.com/hooks",
    body: JSON.stringify({ id: "evt-1", data: { message: "hi" } }),
    timeoutSeconds: 3,
    maxAttempts: 3
  };
  const sent = [];
  try {
    Delivery.findById = () => ({
      async lean() {
        return { ...delivery };
      }
    });
    Delivery.findOneAndUpdate = async (filter, update) => {
      if (delivery.status !== "queued" && delivery.status !== "retry" && delivery.status !== "running") return null;
      if (delivery.attempts >= filter.attempts.$lt) return null;
      Object.assign(delivery, update.$set);
      return { ...delivery };
    };
    Delivery.updateOne = async (filter, update) => {
      if (delivery.attempts !== filter.attempts || delivery.status !== filter.status) return { matchedCount: 0 };
      Object.assign(delivery, update.$set);
      return { matchedCount: 1 };
    };
    Endpoint.findById = () => ({
      select() {
        return this;
      },
      async lean() {
        return { _id: oid, enabled: true, secretEncrypted: "encrypted" };
      }
    });
    secretCrypto.decrypt = () => "test-secret";
    http.runHttp = async request => {
      sent.push(request);
      return { statusCode: 200, response: JSON.stringify({ received: true }) };
    };
    const context = { attempt: 1, maxAttempts: 3, assertLease: () => {} };
    await assert.rejects(webhooks.deliver({ deliveryId: oid }, context), { i18nKey: "recovery_center.dispatch_held" });
    assert.equal(sent.length, 0);
    t.mock.method(require("../../services/recoveryDispatch"), "assertReleased", async () => {});
    const result = await Promise.all([
      webhooks.deliver({ deliveryId: oid }, context),
      webhooks.deliver({ deliveryId: oid }, context)
    ]);
    assert.equal(sent.length, 1);
    assert.equal(result.filter(x => x.skipped).length, 1);
    assert.equal(delivery.status, "delivered");
    assert.equal(sent[0].headers["X-Webhook-Delivery"], oid);
    assert.equal(sent[0].headers["X-Webhook-Signature"].startsWith("sha256="), true);
    assert.equal((await webhooks.deliver({ deliveryId: oid }, { attempt: 2, maxAttempts: 3 })).skipped, true);
  } finally {
    Delivery.findById = original.find;
    Delivery.findOneAndUpdate = original.claim;
    Delivery.updateOne = original.update;
    Endpoint.findById = original.endpoint;
    http.runHttp = original.send;
    secretCrypto.decrypt = original.decrypt;
  }
});
