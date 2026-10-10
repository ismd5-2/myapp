const test = require("node:test");
const assert = require("node:assert/strict");
const webpush = require("web-push");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const Subscription = require("../../models/PushSubscription");
const PushConfig = require("../../models/PushConfig");
const Notification = require("../../models/Notification");
const preferences = require("../../services/notificationPreferences");
const crypto = require("../../services/secretCrypto");
const notifications = require("../../services/notification");
const push = require("../../services/push");

test("notification creation sends real localized push content only to eligible sessions", async () => {
  const original = [];
  const replace = (object, key, value) => {
    original.push(() => {
      object[key] = value;
    });
    object[key] = value;
  };
  const previous = globalThis.configs;
  const sent = [],
    deleted = [];
  let active = true,
    enabled = true,
    revoked = false;
  globalThis.configs = { site_url: "https://example.invalid", single_login_session: false };
  replace(User, "findById", () => ({
    select: () => ({ lean: async () => ({ _id: "recipient", active, status: "active" }) })
  }));
  replace(preferences, "enabled", () => enabled);
  replace(preferences, "resolve", async () => ({
    user: { _id: "recipient", active, status: "active" },
    preferences: { system: { inApp: false, email: false, push: enabled } }
  }));
  replace(Notification, "create", async values => ({ ...values, _id: "notice" }));
  replace(Subscription, "find", () => ({
    limit: () => ({
      lean: async () =>
        ["vi", "en"].map(language => ({
          _id: language,
          language,
          session: language,
          endpoint: "https://fcm.googleapis.com/" + language,
          keys: { auth: "test", p256dh: "test" }
        }))
    })
  }));
  replace(Subscription, "deleteOne", async item => deleted.push(item._id));
  replace(AuthSession, "exists", async () => !revoked);
  replace(PushConfig, "findById", () => ({
    select: () => ({ lean: async () => ({ publicKey: "test", privateKey: "test" }) })
  }));
  replace(crypto, "decrypt", () => "test");
  replace(webpush, "sendNotification", async (subscription, payload) =>
    sent.push({
      endpoint: subscription.endpoint,
      payload: JSON.parse(payload),
      bytes: Buffer.byteLength(payload)
    })
  );
  const create = values => notifications.create({ userId: "recipient", category: "system", ...values });
  try {
    await create({ title: "Bảo trì hệ thống", message: "Hệ thống bảo trì lúc 22:00.\nVui lòng lưu công việc." });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0].payload, {
      title: "Bảo trì hệ thống",
      body: "Hệ thống bảo trì lúc 22:00.\nVui lòng lưu công việc."
    });
    sent.length = 0;
    await create({ titleKey: "notifications.system_title", messageKey: "notifications.system_message" });
    assert.notEqual(sent[0].payload.title, sent[1].payload.title, "each subscription uses its language");
    assert.equal(
      sent[0].payload.title,
      notifications.serialize({ titleKey: "notifications.system_title" }, "vi").title
    );
    sent.length = 0;
    await create({ title: "Yêu cầu", message: "raw approval secret", data: { approvalId: "test", secret: "private" } });
    assert.ok(sent.every(item => !JSON.stringify(item.payload).includes("secret")));
    sent.length = 0;
    await create({ title: "😀".repeat(80), message: '😀\"\\\n'.repeat(500) });
    assert.ok(sent.every(item => item.bytes < 3500 && item.payload.body.endsWith("…")));
    assert.ok(sent.every(item => !item.payload.body.includes("\uFFFD")));
    sent.length = 0;
    await assert.rejects(
      push.deliver("recipient", { notification: { user: "other", title: "Private" } }),
      error => error.statusCode === 400
    );
    assert.equal(sent.length, 0);
    enabled = false;
    await create({ title: "Disabled", message: "No push" });
    assert.equal(sent.length, 0);
    enabled = true;
    active = false;
    await create({ title: "Inactive", message: "No push" });
    assert.equal(sent.length, 0);
    active = true;
    revoked = true;
    await create({ title: "Revoked", message: "No push" });
    assert.equal(sent.length, 0);
    assert.deepEqual(deleted.sort(), ["en", "vi"]);
  } finally {
    for (const restore of original.reverse()) restore();
    globalThis.configs = previous;
  }
});
