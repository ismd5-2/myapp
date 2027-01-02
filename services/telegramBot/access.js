"use strict";
const { hash, unwrap, id, day } = require("../zaloBot/common");
const provider = require("../zaloBot/provider").telegram;
const { Bot, Target } = require("../../models/TelegramBot");
const { Event } = require("../../models/TelegramStore");
const User = require("../../models/User");
const { origin } = require("../loginMethodsSettings");
const account = require("../accountControl");
const { can } = require("../adminPermissions");
async function user(owner, session = null) {
  const u = await User.findById(owner)
    .session(session)
    .select("role permissions status active archivedAt accountControl emailVerification")
    .lean();
  try {
    account.assertAccess(u);
    return u;
  } catch {
    return null;
  }
}
async function customer(bot, chat, session = null) {
  const key = hash(bot._id, String(chat));
  const target = await Target.findOne({ bot: bot._id, kind: "PRIVATE", state: "active", senderKey: key, chatKey: key })
    .session(session)
    .lean();
  if (!target || (!bot.privateLink && String(target.owner) !== String(bot.owner))) return {};
  const u = await user(target.owner, session);
  return u ? { target, user: u } : {};
}
async function allowed(bot) {
  if (bot.origin !== origin()) return false;
  const owner = await user(bot.owner);
  return (
    !!owner &&
    can(owner, "telegram.write") &&
    can(owner, "telegram.bots.manage") &&
    !!(await Bot.exists({ _id: bot._id, revision: bot.revision, purpose: "storefront", active: true, verified: true }))
  );
}
async function call(bot, method, fields, extra) {
  return provider.storeCall(
    unwrap(bot.token),
    method,
    fields,
    async () => (await allowed(bot)) && (!extra || (await extra()))
  );
}
async function record(bot, kind, status, ref = "") {
  await Event.create({
    _id: id(),
    bot: bot._id,
    kind,
    status,
    ref,
    release: bot.store?.release,
    expires: new Date(Date.now() + 7 * day)
  });
}
module.exports = { customer, allowed, call, user, record };
