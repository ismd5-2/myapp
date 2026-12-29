"use strict";
// API 10.5. ! is required, [] a list, | a union, = a discriminator, # a length range.
const schema = require("./schema.json");
const { methods, groups, types, updates } = schema;
const { validation } = require("../../zaloBot/common");
const { check } = validation("telegram");
const own = (object, name) => Object.hasOwn(object, name);
const isRecord = x =>
  x !== null && typeof x === "object" && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
const fileKeys = new Set([
  "media",
  "thumbnail",
  "photo",
  "animation",
  "video",
  "cover",
  "sticker",
  "live_photo",
  "document",
  "audio",
  "voice",
  "video_note",
  "certificate",
  "file"
]);
const modes = new Set(["default", "auto", "inline"]);
function valid(type, value, depth = 0) {
  if (depth > 24) return false;
  const [name, size] = type.replace(/^!/, "").split("#");
  if (name.startsWith("[]"))
    return Array.isArray(value) && value.length <= 1000 && value.every(v => valid(name.slice(2), v, depth + 1));
  if (name.includes("|")) return name.split("|").some(t => valid(t, value, depth + 1));
  if (name.startsWith("=")) return value === name.slice(1);
  if (name === "String") {
    if (typeof value !== "string" || value.includes("\0") || value.length > 131072) return false;
    if (!size) return true;
    const n = size.endsWith("b") ? Buffer.byteLength(value) : Array.from(value).length;
    const [min, max] = size.replace("b", "").split("-").map(Number);
    return n >= min && n <= max;
  }
  if (name === "InputFile") return typeof value === "string" && /^attach:\/\/f[0-9]{1,2}$/.test(value);
  if (name === "Boolean") return typeof value === "boolean";
  if (name === "True") return value === true;
  if (name === "Integer") return Number.isSafeInteger(value);
  if (name === "Float") return Number.isFinite(value);
  const def = types[name];
  if (!def) return false;
  if (Array.isArray(def)) return def.some(key => valid(key, value, depth + 1));
  return record(def, value, depth + 1);
}
function record(def, value, depth = 0) {
  return (
    isRecord(value) &&
    Object.keys(value).every(k => own(def, k)) &&
    Object.entries(def).every(([k, t]) => (own(value, k) ? valid(t, value[k], depth) : !t.startsWith("!")))
  );
}
function inspect(value, refSet, key = "", depth = 0) {
  check(depth < 30, "invalid", 400);
  if (typeof value === "string") {
    if (value.startsWith("attach://")) {
      check(fileKeys.has(key) && /^attach:\/\/f[0-9]{1,2}$/.test(value), "invalid", 400);
      refSet.add(value.slice(9));
    }
    return;
  }
  if (value && typeof value === "object")
    for (const [k, v] of Object.entries(value)) {
      check(
        !["__proto__", "prototype", "constructor"].includes(k) && !k.includes(".") && !k.startsWith("$"),
        "invalid",
        400
      );
      inspect(v, refSet, k, depth + 1);
    }
}
const fixed = bot =>
  bot.purpose === "storefront"
    ? ["message", "my_chat_member", "callback_query", "pre_checkout_query"]
    : ["message", "my_chat_member"];
const allowed = bot => [...new Set([...fixed(bot), ...(bot.apiUpdates || []).filter(k => updates.includes(k))])];
const endpoint = bot => bot.origin + "/api/integrations/telegram-bot/webhook/" + bot._id;
const same = (x, y) =>
  Array.isArray(x) &&
  Array.isArray(y) &&
  x.length === y.length &&
  new Set(y).size === y.length &&
  y.every(k => x.includes(k));
const special = new Set(["setWebhook", "deleteWebhook", "getUpdates", "logOut", "close"]);
const restricted = new Set(["getManagedBotToken", "replaceManagedBotToken"]);
const finance = new Set([
  ...groups[9],
  ...groups[13],
  "transferBusinessAccountStars",
  "getBusinessAccountStarBalance",
  "createChatSubscriptionInviteLink",
  "editChatSubscriptionInviteLink",
  "approveSuggestedPost",
  "deleteBusinessAccountGift"
]);
function risk(method, p = {}) {
  if (special.has(method) || restricted.has(method) || method === "setManagedBotAccessSettings") return "access";
  if (finance.has(method) || p.allow_paid_broadcast || p.suggested_post_parameters) return "money";
  if (method.startsWith("get")) return "read";
  if (
    /^(delete|remove|ban|revoke|promote|restrict|leave|unpinAll|setChatPermissions|setMySettings|setMyDefault|verify|exportChat)/.test(
      method
    )
  )
    return "admin";
  return "write";
}
function prepare(bot, method, values) {
  check(typeof method === "string" && own(methods, method) && isRecord(values), "invalid", 400);
  const files = new Set();
  inspect(values, files);
  const p = { ...values };
  if (method === "setWebhook") {
    check(
      !["url", "secret_token", "certificate", "ip_address"].some(k => own(p, k)) && !p.drop_pending_updates,
      "apiHookGuard",
      400
    );
    p.url = endpoint(bot);
    p.allowed_updates ??= allowed(bot);
    p.drop_pending_updates = false;
  }
  const def = methods[method];
  check(record(def, p), "invalid", 400);
  if (p.allowed_updates)
    check(
      p.allowed_updates.every(k => updates.includes(k)) && new Set(p.allowed_updates).size === p.allowed_updates.length,
      "invalid",
      400
    );
  if (method === "setWebhook") {
    check(
      fixed(bot).every(k => p.allowed_updates.includes(k)) &&
        (p.max_connections == null || (p.max_connections >= 1 && p.max_connections <= 100)),
      "apiHookGuard",
      400
    );
  }
  if (method === "deleteWebhook") check(!p.drop_pending_updates, "apiHookGuard", 400);
  if (method === "getUpdates")
    check(
      (p.timeout ?? 0) >= 0 && (p.timeout ?? 0) <= 20 && (p.limit ?? 100) >= 1 && (p.limit ?? 100) <= 100,
      "invalid",
      400
    );
  if (method === "setMySettings") {
    check(
      Object.keys(p).length > 0 &&
        (!own(p, "callback_query_mode") || modes.has(p.callback_query_mode)) &&
        (!own(p, "inline_feedback_share_denominator") ||
          [0, 1, 10, 100, 1000].includes(p.inline_feedback_share_denominator)),
      "invalid",
      400
    );
    check(
      bot.purpose !== "storefront" ||
        (!p.has_topics_enabled && (!p.callback_query_mode || p.callback_query_mode === "default")),
      "apiStoreGuard",
      400
    );
  }
  if (def.chat_id && !def.chat_id.startsWith("!") && !p.chat_id && def.ephemeral_message_parameters)
    check(p.ephemeral_message_parameters?.callback_query_id, "invalid", 400);
  if (def.inline_message_id && def.message_id)
    check(
      p.inline_message_id ? !own(p, "chat_id") && !own(p, "message_id") : !!p.chat_id && p.message_id > 0,
      "invalid",
      400
    );
  if (p.chat_id !== undefined)
    check(
      Number.isSafeInteger(p.chat_id) ? p.chat_id !== 0 : /^(@[a-zA-Z0-9_]{1,64}|-?[1-9][0-9]{0,15})$/.test(p.chat_id),
      "invalid",
      400
    );
  if (p.language_code) check(/^[a-z]{2}$/.test(p.language_code), "invalid", 400);
  if (p.commands)
    check(
      p.commands.length <= 100 &&
        new Set(p.commands.map(c => c.command)).size === p.commands.length &&
        p.commands.every(c => /^[a-z0-9_]{1,32}$/.test(c.command)),
      "invalid",
      400
    );
  if (p.latitude != null) check(Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180, "invalid", 400);
  if (method === "sendMediaGroup") check(p.media.length >= 2 && p.media.length <= 10, "invalid", 400);
  if (method === "sendPoll")
    check(
      p.options.length > 0 &&
        p.options.length <= 12 &&
        (!p.type || ["quiz", "regular"].includes(p.type)) &&
        (!p.open_period || !p.close_date) &&
        (p.type !== "quiz" || p.correct_option_ids?.length > 0),
      "invalid",
      400
    );
  if (method === "editMessageText") check(Boolean(p.text) !== Boolean(p.rich_message), "invalid", 400);
  if (p.rich_message)
    check(["html", "markdown", "blocks"].filter(k => own(p.rich_message, k)).length === 1, "invalid", 400);
  if (p.parse_mode)
    check(
      ["html", "markdown", "markdownv2"].includes(p.parse_mode.toLowerCase()) && !p.entities && !p.caption_entities,
      "invalid",
      400
    );
  if (p.prices)
    check(
      p.prices.length > 0 &&
        (p.currency !== "XTR" || (p.prices.length === 1 && p.prices[0].amount > 0 && !p.provider_token)),
      "invalid",
      400
    );
  if (p.subscription_period != null)
    check(
      p.subscription_period === 2592000 && (method === "createChatSubscriptionInviteLink" || p.currency === "XTR"),
      "invalid",
      400
    );
  if (method === "getStarTransactions")
    check((p.offset ?? 0) >= 0 && (p.limit ?? 100) >= 1 && (p.limit ?? 100) <= 100, "invalid", 400);
  if (p.reply_markup?.inline_keyboard)
    check(
      p.reply_markup.inline_keyboard.every(
        row =>
          row.length &&
          row.every(
            b => Object.keys(b).filter(k => !["text", "icon_custom_emoji_id", "style"].includes(k)).length === 1
          )
      ),
      "invalid",
      400
    );
  return { params: p, files: [...files].sort(), risk: risk(method, p) };
}
module.exports = { schema, valid, record, prepare, risk, fixed, allowed, same, endpoint, special, restricted, finance };
