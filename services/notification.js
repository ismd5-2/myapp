const Notification = require("../models/Notification");
const i18n = require("./i18n");
const realtime = require("./realtime");

function serialize(item, lang = "vi") {
  return {
    id: item._id,
    type: item.type,
    title: i18n.translate(lang, item.titleKey, item.params),
    message: i18n.translate(lang, item.messageKey, item.params),
    data: item.data || {}, read: Boolean(item.readAt), readAt: item.readAt,
    createdAt: item.createdAt
  };
}
async function create({ userId, type = "info", titleKey, messageKey, params = {}, data = {}, lang = "vi" }) {
  const item = await Notification.create({ user: userId, type, titleKey, messageKey, params, data });
  const payload = serialize(item, lang);
  await realtime.emit(realtime.userChannel(userId), "notification:new", payload);
  return payload;
}
async function list(userId, lang, { limit = 30, unreadOnly = false } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const query = { user: userId }; if (unreadOnly) query.readAt = null;
  const items = await Notification.find(query).sort({ createdAt: -1 }).limit(safeLimit).lean();
  return items.map(item => serialize(item, lang));
}
async function markRead(userId, id) { return Notification.findOneAndUpdate({ _id: id, user: userId }, { $set: { readAt: new Date() } }, { new: true }); }
async function markAllRead(userId) { return Notification.updateMany({ user: userId, readAt: null }, { $set: { readAt: new Date() } }); }
module.exports = { create, list, markRead, markAllRead, serialize };
