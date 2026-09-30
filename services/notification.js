/**
 * Tạo và truy vấn thông báo trong ứng dụng, đồng thời đẩy realtime + Web Push.
 */
const Notification = require("../models/Notification");
const i18n = require("./i18n");
const realtime = require("./realtime");

function serialize(item, lang = "vi") {
  return {
    id: item._id,
    type: item.type,
    title: item.title || i18n.translate(lang, item.titleKey, item.params),
    message: item.message || i18n.translate(lang, item.messageKey, item.params),
    data: item.data || {},
    read: Boolean(item.readAt),
    readAt: item.readAt,
    createdAt: item.createdAt
  };
}
async function create({
  userId,
  type = "info",
  titleKey = "notifications.system_title",
  messageKey = "notifications.system_message",
  title = "",
  message = "",
  params = {},
  data = {},
  lang = "vi",
  dedupeKey
}) {
  const values = { user: userId, type, titleKey, messageKey, title, message, params, data };
  let item;
  if (dedupeKey !== undefined) {
    if (typeof dedupeKey !== "string" || !dedupeKey.length || dedupeKey.length > 200)
      throw new TypeError("Invalid notification deduplication key");
    // The index also protects concurrent deliveries from different app instances.
    await Notification.init();
    let result;
    try {
      result = await Notification.findOneAndUpdate(
        { user: userId, dedupeKey },
        { $setOnInsert: { ...values, dedupeKey, createdAt: new Date(), updatedAt: new Date() } },
        { upsert: true, new: true, runValidators: true, includeResultMetadata: true, timestamps: false }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await Notification.findOne({ user: userId, dedupeKey });
      if (!existing) throw error;
      return serialize(existing, lang);
    }
    item = result.value;
    if (result.lastErrorObject.updatedExisting) return serialize(item, lang);
  } else item = await Notification.create(values);
  const payload = serialize(item, lang);
  await realtime.emit(realtime.userChannel(userId), "notification:new", payload);
  try {
    await require("./push").deliver(userId);
  } catch (error) {
    require("./logger").warn("push.dispatch_failed", { code: error.code, statusCode: error.statusCode });
  }
  return payload;
}
async function list(userId, lang, { limit = 30, unreadOnly = false } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const query = { user: userId };
  if (unreadOnly) query.readAt = null;
  const items = await Notification.find(query).sort({ createdAt: -1 }).limit(safeLimit).lean();
  return items.map(item => serialize(item, lang));
}
async function markRead(userId, id) {
  return Notification.findOneAndUpdate({ _id: id, user: userId }, { $set: { readAt: new Date() } }, { new: true });
}
async function markAllRead(userId) {
  return Notification.updateMany({ user: userId, readAt: null }, { $set: { readAt: new Date() } });
}
async function inbox(userId, lang, { before, limit = 20 } = {}) {
  const validation = require("./validation");
  if (before) validation.objectId(before);
  const count = validation.integer(limit, { min: 1, max: 50, fallback: 20 });
  const query = { user: userId, ...(before ? { _id: { $lt: before } } : {}) };
  const [items, unread] = await Promise.all([
    Notification.find(query)
      .sort({ _id: -1 })
      .limit(count + 1)
      .lean(),
    Notification.countDocuments({ user: userId, readAt: null })
  ]);
  return {
    items: items.slice(0, count).map(item => serialize(item, lang)),
    unread,
    nextCursor: items.length > count ? String(items[count - 1]._id) : null
  };
}
module.exports = { create, inbox, list, markRead, markAllRead, serialize };
