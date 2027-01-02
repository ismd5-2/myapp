"use strict";
const { id, hash, day, wrap, unwrap } = require("../zaloBot/common");
const { Target, Bot } = require("../../models/TelegramBot");
const { Session, Watch, Thread } = require("../../models/TelegramStore");
const { call, customer, record, allowed } = require("./access");
const { makeKeyboard, resolve } = require("./menu");
const { render } = require("./screens");
const keyboard = lang => (lang === "en" ? ["Menu", "🛍 Shop", "💬 Support"] : ["Menu", "🛍 Mua nhanh", "💬 Hỗ trợ"]);
const commands = new Map(
  Object.entries({
    "/start": "home",
    "/menu": "home",
    "/faq": "faq",
    "/shop": "catalog",
    "/orders": "orders",
    "/profile": "profile",
    "/support": "support",
    "/paysupport": "paysupport",
    "/terms": "terms",
    "/privacy": "privacy",
    "/language": "language",
    "/cancel": "home",
    "/stop": "stop",
    "/clear": "clear",
    "/help": "support",
    "/watchlist": "watchlist"
  })
);
for (const lang of ["vi", "en"]) keyboard(lang).forEach((s, i) => commands.set(s, ["home", "catalog", "support"][i]));
function transition(state, cmd) {
  if (cmd.action === "back") cmd = state.stack.pop() || { action: "home" };
  else if (["home", "language", "clear"].includes(cmd.action)) state.stack = [];
  else if (state.current) state.stack = state.stack.concat(state.current).slice(-10);
  state.current = ["catalog", "page", "home", "orders", "support", "detail", "profile"].includes(cmd.action)
    ? cmd
    : null;
  return cmd;
}
async function deliver(bot, chat, state, view, target) {
  const fields = {
    chat_id: chat,
    text: view.text,
    reply_markup: makeKeyboard(view.rows, state, state.lang),
    link_preview_options: { is_disabled: true },
    protect_content: true
  };
  const guard = async () =>
    !!(await Bot.exists({ _id: bot._id, "store.release": state.release, "store.paused": { $ne: true } })) &&
    (!target || !!(await Target.exists({ _id: target._id, state: "active", revision: target.revision })));
  async function send() {
    const method = state.mid ? "editMessageText" : "sendMessage";
    const payload = { ...fields };
    if (state.mid) {
      delete payload.protect_content;
      payload.message_id = state.mid;
    }
    return call(bot, method, payload, guard);
  }
  let result = await send();
  if (result.error === "missing") {
    delete state.mid;
    result = await send();
  }
  if (result.error === "400" && view.rows.flat().some(b => b.icon)) {
    for (const b of fields.reply_markup.inline_keyboard.flat()) delete b.icon_custom_emoji_id;
    result = await send();
  }
  if (result.result?.message_id) state.mid = result.result.message_id;
  if (result.error === "429" && result.retryAfter > 0 && result.retryAfter <= 3) {
    await new Promise(r => setTimeout(r, result.retryAfter * 1000));
    result = await send();
    if (result.result?.message_id) state.mid = result.result.message_id;
  }
  return result;
}
async function run(bot, body, chat, value, query) {
  const botId = bot._id;
  const key = hash(botId, String(chat));
  const shop = bot.store;
  const search = /^\/(?:shop|search)\s+(.{1,60})$/u.exec(value);
  const command = search
    ? "catalog"
    : commands.get(value) || (/^\/start [a-zA-Z0-9_-]{1,64}$/.test(value) ? "home" : null);
  const { target, user } = await customer(bot, chat);
  const old = await Session.findById(key).lean();
  const now = Date.now();
  const prev = old?.expires > now && old.payload ? unwrap(old.payload) : null;
  const valid =
    prev && prev.revision === bot.revision && prev.release === shop?.release && old.target === (target?._id || "");
  if (!query && !command && (!prev?.compose || value.startsWith("/"))) {
    if (value === "/ai on")
      return !shop?.live?.ai || shop.paused || !!(target && (await Thread.exists({ _id: target._id })));
    if (value.startsWith("/")) return true;
    return !shop?.live?.ai || shop.paused || !!(target && (await Thread.exists({ _id: target._id })));
  }
  if (command === "stop") {
    if (target) {
      await Target.updateOne(
        { _id: target._id },
        { $set: { storeAlerts: false, storeConsentAt: new Date(), storeStoppedAt: new Date() } }
      );
      await Watch.deleteMany({ target: target._id });
      await Thread.deleteOne({ _id: target._id });
    }
    await Session.deleteOne({ _id: key });
    await call(bot, "sendMessage", { chat_id: chat, text: "✓ /stop", reply_markup: { remove_keyboard: true } });
    return true;
  }
  if (!shop?.live || shop.paused) {
    if (command === "paysupport" || command === "support" || command === "home")
      await call(bot, "sendMessage", {
        chat_id: chat,
        text: shop?.live?.support ? "@" + shop.live.support : "/support · " + bot.origin
      });
    return true;
  }
  if (!(await allowed(bot))) return true;
  const usage = await require("../zaloBot/outbox").telegram.count(
    "store." + key + "." + Math.floor(now / 60000),
    35,
    new Date(now + 120000)
  );
  if (!usage) return true;
  const state = valid
    ? prev
    : {
        lang: target?.storeLanguage || bot.language || "vi",
        revision: bot.revision,
        release: shop.release,
        stack: [],
        mid: prev?.mid,
        keys: prev?.keys
      };
  const lease = id();
  const filter = {
    _id: key,
    revision: old?.revision || lease,
    $or: [{ busyUntil: { $lte: new Date() } }, { busyUntil: { $exists: false } }]
  };
  let claim;
  try {
    claim = await Session.findOneAndUpdate(
      filter,
      { $set: { revision: lease, bot: botId, busyUntil: new Date(now + 50000), expires: new Date(now + 1800000) } },
      { upsert: !old, returnDocument: "after" }
    );
  } catch (e) {
    if (e.code === 11000) return true;
    throw e;
  }
  if (!claim) return true;
  const selector = { _id: key, revision: lease };
  try {
    let cmd = query
      ? resolve(state, query, bot.revision, shop.release, now)
      : { action: command || "previewTicket", dest: command ? "" : value, ...(search && { search: search[1] }) };
    if (
      !cmd ||
      (!valid && !command) ||
      ((cmd.action === "buy" || cmd.action === "confirmTicket") && now > state.confirmUntil)
    )
      cmd = { action: "home" };
    if (["compose", "confirmTicket", "support", "paysupport"].includes(cmd.action)) {
      const inbox = require("../zaloBot/inbox").telegram;
      const peer = { chat: { id: String(chat) }, from: { id: String(chat) } };
      if (cmd.action === "support" || cmd.action === "paysupport") await inbox.close(bot, peer);
      else await inbox.off(bot, peer);
    }
    if (cmd.action === "clear") {
      if (state.mid) await call(bot, "deleteMessage", { chat_id: chat, message_id: state.mid });
      delete state.mid;
      cmd = { action: "home" };
    }
    if (target && shop.live.tracking && /^\/start r_[a-f0-9]{24}$/.test(value)) {
      const src = await Target.findOne({
        bot: botId,
        storeCode: value.slice(9),
        state: "active",
        _id: { $ne: target._id }
      }).lean();
      if (src)
        await Target.updateOne(
          { _id: target._id, storeReferral: { $exists: false } },
          { $set: { storeReferral: src._id } }
        );
    }
    delete state.compose;
    if (cmd.action !== "confirmTicket") delete state.draft;
    const view = await render(
      { bot, chat, target, user, state, key: hash(botId, body.update_id) },
      transition(state, cmd)
    );
    if (state.keys !== state.lang) {
      const sent = await call(bot, "sendMessage", {
        chat_id: chat,
        text: state.lang === "vi" ? "Phím thao tác nhanh" : "Quick actions",
        reply_markup: { keyboard: [keyboard(state.lang)], resize_keyboard: true, is_persistent: true }
      });
      if (!sent.error) state.keys = state.lang;
    }
    if (!(await Session.exists(selector))) return true;
    const result = await deliver(bot, chat, state, view, target);
    state.until = Date.now() + 1800000;
    state.confirmUntil = Date.now() + 300000;
    await Session.updateOne(selector, {
      $set: { payload: wrap(state), target: target?._id || "", expires: new Date(state.until) },
      $unset: { busyUntil: 1 }
    });
    await record(bot, cmd.action, result.error || "accepted");
    return true;
  } catch (e) {
    await Session.deleteOne(selector);
    await record(bot, "menu", "failed");
    await call(bot, "sendMessage", {
      chat_id: chat,
      text: "Không thể hoàn tất · Unable to complete. /menu · /paysupport"
    });
    return true;
  }
}
async function callback(bot, body) {
  const q = body.callback_query;
  if (!bot.active || !bot.verified || typeof q.id !== "string" || q.id.length > 256) return;
  const test = typeof q.data === "string" && q.data.startsWith("test_");
  await call(bot, "answerCallbackQuery", {
    callback_query_id: q.id,
    ...(test && { text: bot.language === "vi" ? "Thử nút thành công" : "Button test passed" })
  });
  if (test) return;
  if (
    q.from?.is_bot !== false ||
    !Number.isSafeInteger(q.from.id) ||
    q.message?.chat?.type !== "private" ||
    q.message.chat.id !== q.from.id ||
    hash(q.message.from?.id) !== bot.account
  )
    return;
  return run(bot, body, q.from.id, "", q);
}
module.exports = {
  callback,
  message: (bot, body, m, value) => run(bot, body, Number(m.from.id), value),
  transition,
  keyboard
};
