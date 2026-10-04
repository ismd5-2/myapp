/**
 * Web Push: quản lý khoá VAPID, kiểm tra và lưu subscription, gửi thông báo đẩy.
 * Endpoint subscription bị giới hạn trong danh sách nhà cung cấp hợp lệ để không bị lợi dụng làm SSRF.
 */
const webpush = require("web-push");
const PushConfig = require("../models/PushConfig");
const Subscription = require("../models/PushSubscription");
const AuthSession = require("../models/AuthSession");
const User = require("../models/User");
const crypto = require("./secretCrypto");
const config = require("./config");
const AppError = require("./appError");
const logger = require("./logger");
const notificationPreferences = require("./notificationPreferences");
const sessionPolicy = require("./sessionPolicy");

function subject() {
  try {
    const url = new URL(config.get("site_url", "") || process.env.APP_URL || "");
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    return url.origin;
  } catch {
    throw new AppError(503, "notifications.push_setup_required");
  }
}
function normalizeSubscription(value) {
  let url;
  try {
    url = new URL(value?.endpoint);
  } catch {
    throw new AppError(400, "errors.validation");
  }
  // Explicit push-provider hosts prevent authenticated clients from using this as an SSRF proxy.
  const allowed = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
  const host = url.hostname;
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !(allowed.includes(host) || /^[a-z0-9-]+\.notify\.windows\.com$/.test(host)) ||
    url.href.length > 2048
  )
    throw new AppError(400, "errors.validation");
  const keys = {};
  for (const [key, bytes] of [
    ["p256dh", 65],
    ["auth", 16]
  ]) {
    const raw = value?.keys?.[key];
    if (typeof raw !== "string" || !/^[A-Za-z0-9_-]+$/.test(raw) || Buffer.from(raw, "base64url").length !== bytes)
      throw new AppError(400, "errors.validation");
    keys[key] = raw;
  }
  if (Buffer.from(keys.p256dh, "base64url")[0] !== 4) throw new AppError(400, "errors.validation");
  return { endpoint: url.href, keys };
}
async function publicKey() {
  subject();
  let doc = await PushConfig.findById("webpush");
  if (!doc) {
    const pair = webpush.generateVAPIDKeys();
    try {
      doc = await PushConfig.findOneAndUpdate(
        { _id: "webpush" },
        {
          $setOnInsert: { publicKey: pair.publicKey, privateKey: crypto.encrypt(pair.privateKey) }
        },
        { upsert: true, new: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      doc = await PushConfig.findById("webpush");
    }
  }
  return doc.publicKey;
}
async function subscribe(userId, sessionId, value, language) {
  const subscription = normalizeSubscription(value);
  const session = await AuthSession.findOne({
    _id: sessionId,
    user: userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  });
  if (!session) throw new AppError(401, "errors.invalid_token");
  await publicKey();
  const existing = await Subscription.findOne({ endpoint: subscription.endpoint });
  if (existing && String(existing.user) !== String(userId)) throw new AppError(409, "notifications.push_other_account");
  if (!existing && (await Subscription.countDocuments({ user: userId })) >= 5) {
    await Subscription.deleteMany({ user: userId, session: { $ne: sessionId } });
    if ((await Subscription.countDocuments({ user: userId })) >= 5) throw new AppError(409, "notifications.push_limit");
  }
  await Subscription.findOneAndUpdate(
    { endpoint: subscription.endpoint, user: userId },
    {
      $set: {
        ...subscription,
        session: sessionId,
        language: language === "en" ? "en" : "vi",
        expiresAt: session.expiresAt
      }
    },
    { upsert: true, runValidators: true }
  );
}
async function unsubscribe(userId, sessionId) {
  await Subscription.deleteMany({ user: userId, session: sessionId });
}
async function status(userId, sessionId) {
  return {
    subscribed: Boolean(await Subscription.exists({ user: userId, session: sessionId, expiresAt: { $gt: new Date() } }))
  };
}
async function deliver(userId, { category = "system" } = {}) {
  const user = await User.findById(userId).select("+activeSessionId").lean();
  if (
    !user ||
    user.active === false ||
    user.status !== "active" ||
    user.permissions?.login === false ||
    !notificationPreferences.enabled(user, category, "push")
  )
    return;
  const subscriptions = await Subscription.find({ user: userId }).limit(5).lean();
  if (!subscriptions.length) return;
  const keys = await PushConfig.findById("webpush").select("+privateKey").lean();
  if (!keys) return;
  const vapidDetails = { subject: subject(), publicKey: keys.publicKey, privateKey: crypto.decrypt(keys.privateKey) };
  await Promise.all(
    subscriptions.map(async item => {
      const session = await AuthSession.exists({
        _id: item.session,
        user: userId,
        revokedAt: null,
        expiresAt: { $gt: new Date() }
      });
      if (
        !session ||
        (sessionPolicy.singleSession() && user.activeSessionId && String(user.activeSessionId) !== String(item.session))
      ) {
        await Subscription.deleteOne({ _id: item._id });
        return;
      }
      try {
        // Generic lock-screen text avoids leaking private message contents on shared devices.
        const payload =
          item.language === "en"
            ? { title: "New notification", body: "Open the app to view your notification." }
            : { title: "Thông báo mới", body: "Mở ứng dụng để xem thông báo của bạn." };
        await webpush.sendNotification({ endpoint: item.endpoint, keys: item.keys }, JSON.stringify(payload), {
          vapidDetails,
          TTL: 60,
          timeout: 5000,
          urgency: "normal"
        });
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) await Subscription.deleteOne({ _id: item._id });
        else
          logger.warn("push.delivery_failed", {
            userId: String(userId),
            statusCode: error.statusCode,
            code: error.code
          });
      }
    })
  );
}
module.exports = { publicKey, subscribe, unsubscribe, status, deliver, normalizeSubscription };
