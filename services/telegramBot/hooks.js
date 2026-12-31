"use strict";
const { Bot, Target, Inbox } = require("../../models/TelegramBot");
const { validation, id, hash, equal, wrap, unwrap, day } = require("../zaloBot/common");
const { change } = require("../zaloBot/signals").telegram;
const provider = require("../zaloBot/provider").telegram;
const { origin } = require("../loginMethodsSettings");
const ownership = require("./ownership");
const { check } = validation("telegram");
const positive = n => Number.isSafeInteger(n) && n > 0;
const { allowed, same } = require("./api/catalog");
const { capture } = require("./api/events");
async function validateBot(who, token) {
  check(
    who?.is_bot === true &&
      positive(who.id) &&
      hash(who.id) === ownership.account(token) &&
      typeof who.username === "string" &&
      /^[a-z0-9_]{3,32}$/i.test(who.username),
    "badToken"
  );
  check(ownership.account(ownership.loginToken()) !== hash(who.id), "conflict");
}
async function info(token) {
  const { result, error } = await provider.call(token, "getWebhookInfo");
  check(!error && typeof result?.url === "string", "apiResponse", 502);
  return result;
}
function matches(status, endpoint, bot) {
  return (
    status.url === endpoint &&
    Array.isArray(status.allowed_updates) &&
    (same(status.allowed_updates, allowed(bot)) ||
      (bot.apiPending?.updates && same(status.allowed_updates, bot.apiPending.updates)))
  );
}
async function disable(bot, diagnostic) {
  await Bot.updateOne(
    { _id: bot._id, revision: bot.revision },
    {
      $set: {
        active: false,
        verified: false,
        mcp: false,
        diagnostic,
        revision: id(),
        tested: new Date()
      },
      $unset: { challenge: 1, challengeUntil: 1 }
    }
  );
  change(bot.owner);
}
async function activate(bot, endpoint, test) {
  check(!bot.apiPending, "apiHookGuard");
  const token = unwrap(bot.token);
  const who = await provider.call(token, "getMe");
  if (who.error === "401") await disable(bot, "401");
  check(who.result && hash(who.result.id) === bot.account, "badToken");
  await validateBot(who.result, token);
  await ownership.reserve("core", token);
  const previous = await info(token);
  if ((previous.url && previous.url !== endpoint) || (test && !matches(previous, endpoint, bot))) {
    await disable(bot, previous.url ? "conflict" : "webhookMissing");
    check(false, previous.url ? "conflict" : "webhookMissing");
  }
  if (test && bot.active && bot.verified) {
    await Bot.updateOne(
      { _id: bot._id, revision: bot.revision },
      {
        $set: {
          tested: new Date(),
          diagnostic: "ok",
          groups: who.result.can_join_groups === true,
          username: who.result.username
        }
      }
    );
    return { verified: true, diagnostic: "ok" };
  }
  const nonce = id();
  const revision = id();
  const update = await Bot.updateOne(
    { _id: bot._id, revision: bot.revision },
    {
      $set: {
        active: false,
        verified: false,
        mcp: false,
        revision,
        checkedAt: null,
        username: who.result.username,
        groups: who.result.can_join_groups === true,
        diagnostic: "pending",
        tested: new Date(),
        challenge: hash(nonce),
        challengeUntil: new Date(Date.now() + 300000)
      }
    }
  );
  check(update.matchedCount, "stale");
  if (!test) {
    const response = await provider.call(token, "setWebhook", {
      url: endpoint,
      secret_token: unwrap(bot.hook),
      allowed_updates: allowed(bot),
      ...(bot.apiConnections && { max_connections: bot.apiConnections }),
      drop_pending_updates: false
    });
    check(response.result === true && matches(await info(token), endpoint, bot), "apiResponse", 502);
  }
  return {
    verified: false,
    diagnostic: "pending",
    command: "/verify " + nonce,
    username: who.result.username,
    expires: new Date(Date.now() + 300000)
  };
}
async function member(token, chat_id, user_id) {
  const { result } = await provider.call(token, "getChatMember", { chat_id, user_id });
  return String(result?.user?.id) === user_id ? result : null;
}
async function canBind(bot, chat, from) {
  const room = chat.split(":")[0],
    token = unwrap(bot.token);
  const self = await member(token, room, token.split(":")[0]);
  if (!["creator", "administrator", "member"].includes(self?.status)) return false;
  const user = await member(token, room, from);
  return ["creator", "administrator"].includes(user?.status) && user.user.is_bot === false;
}
async function block(bot, room, inbox) {
  if (!Number.isSafeInteger(room)) return;
  const key = hash(bot._id, String(room));
  const targets = await Target.find({ bot: bot._id, $or: [{ chatKey: key }, { roomKey: key }] }).lean();
  for (const target of targets) {
    await Target.updateOne(
      { _id: target._id, revision: target.revision },
      { $set: { state: "blocked", revision: id() } }
    );
    await inbox.unlink(target);
    if (target.kind === "PRIVATE") {
      await Target.updateMany(
        { bot: bot._id, kind: "GROUP", owner: target.owner, senderKey: target.senderKey },
        { $set: { state: "blocked", revision: id() } }
      );
    }
    change(target.owner);
  }
  if (room > 0) await inbox.off(bot, { chat: { id: String(room) }, from: { id: String(room) } });
}
function normalize(bot, message) {
  if (
    !message ||
    message.from?.is_bot !== false ||
    !positive(message.from.id) ||
    !positive(message.message_id) ||
    !positive(message.date) ||
    message.date * 1000 > Date.now() + 60000 ||
    message.date * 1000 < Date.now() - day ||
    message.sender_chat ||
    message.forward_origin ||
    message.forward_date ||
    message.via_bot ||
    message.is_automatic_forward ||
    message.business_connection_id ||
    message.external_reply ||
    message.quote ||
    message.has_protected_content
  )
    return;
  const room = message.chat?.id;
  const group = ["group", "supergroup"].includes(message.chat?.type);
  if (!Number.isSafeInteger(room) || (group ? room >= 0 : message.chat?.type !== "private" || room !== message.from.id))
    return;
  const topic = message.is_topic_message === true;
  if (topic && (!group || !positive(message.message_thread_id))) return;
  const chat = String(room) + (topic ? ":" + message.message_thread_id : "");
  const kind = group ? "GROUP" : "PRIVATE";
  const m = {
    chat: { id: chat, chat_type: kind },
    from: { id: String(message.from.id), is_bot: false },
    message_id: String(message.message_id),
    date: message.date * 1000
  };
  const media = ["photo", "document", "audio", "voice", "video", "sticker"].some(k => message[k]);
  if (typeof message.text !== "string" && !media) return;
  let value = media ? message.caption || "" : message.text;
  if (typeof value !== "string" || value.length > 2000) return;
  value = value.trim();
  const name = bot.username.toLowerCase();
  const command = /^(\/[a-z_]+)@(\w+)(?=\s|$)/i.exec(value);
  if (command) {
    if (command[2].toLowerCase() !== name) return;
    value = command[1] + value.slice(command[0].length);
  }
  const mention = value.split(/\s+/)[0].toLowerCase() === "@" + name;
  if (mention) value = value.slice(name.length + 1).trim();
  if (
    group &&
    !/^\/bind /.test(value) &&
    !mention &&
    !(message.reply_to_message?.from?.is_bot === true && hash(message.reply_to_message.from.id) === bot.account)
  )
    return;
  if ((media && value.startsWith("/")) || (!media && !value)) return;
  m.text = value;
  return { m, value: value || null };
}
// Raw access is opt-in. Never pass embedded conversations, contacts or unrelated update fields.
function envelope(body) {
  const allowedFields = new Set([
    "message_id",
    "message_thread_id",
    "is_topic_message",
    "date",
    "chat",
    "from",
    "text",
    "caption",
    "photo",
    "video",
    "audio",
    "document",
    "sticker",
    "voice"
  ]);
  const message = Object.fromEntries(Object.entries(body.message).filter(([key]) => allowedFields.has(key)));
  return { update_id: body.update_id, message };
}
async function route(bot, body, accept, inbox) {
  const membership = body.my_chat_member;
  if (membership) {
    const member = membership.new_chat_member;
    if (
      hash(member?.user?.id) === bot.account &&
      (["left", "kicked"].includes(member.status) || (member.status === "restricted" && !member.can_send_messages))
    )
      await block(bot, membership.chat?.id, inbox);
    return;
  }
  if (body.message?.migrate_to_chat_id) return block(bot, body.message.chat?.id, inbox);
  if (bot.purpose === "storefront") {
    if (body.pre_checkout_query || body.message?.successful_payment || body.message?.refunded_payment)
      return require("./stars").receive(bot, body);
    if (body.callback_query) return require("./runtime").callback(bot, body);
  }
  const parsed = normalize(bot, body.message);
  if (!parsed) return;
  const { m, value } = parsed;
  const kind = m.chat.chat_type;
  if (value?.startsWith("/verify ")) {
    if (
      kind === "PRIVATE" &&
      !bot.active &&
      bot.challengeUntil > new Date() &&
      equal(bot.challenge, hash(value.slice(8)))
    ) {
      const verified = await Bot.updateOne(
        { _id: bot._id, revision: bot.revision, challenge: bot.challenge, challengeUntil: { $gt: new Date() } },
        {
          $set: { active: true, verified: true, diagnostic: "ok", tested: new Date() },
          $unset: { challenge: 1, challengeUntil: 1 }
        }
      );
      if (verified.modifiedCount) change(bot.owner);
    }
    return;
  }
  if (!bot.active || !bot.verified) return;
  if (kind === "PRIVATE" && value === "/ai off") return inbox.off(bot, m);
  if (bot.purpose === "storefront" && !/^\/link /.test(value)) {
    if (kind !== "PRIVATE" || !value) return;
    if (value === "/stop" || value === "/support" || value === "/paysupport") await inbox.off(bot, m);
    const handled = await require("./runtime").message(bot, body, m, value);
    if (handled) return;
  }
  if (bot.mcp && accept && (!value?.startsWith("/") || (kind === "PRIVATE" && value === "/ai on"))) {
    await accept(bot, m, value, envelope(body));
    return;
  }
  if (
    !/^\/(?:link|bind|status|tasks|ci|deploy|vps|backup|security|stats|errors|ask|help)(?: |$)/.test(value) ||
    (value.startsWith("/ask ") && !bot.ask) ||
    (kind === "GROUP" && !value.startsWith("/bind "))
  )
    return;
  await Inbox.updateOne(
    { _id: hash(bot._id, m.chat.id, m.message_id) },
    {
      $setOnInsert: {
        bot: bot._id,
        revision: bot.revision,
        body: wrap({ kind, chat: m.chat.id, from: m.from.id, text: value }),
        state: "queued",
        expires: new Date(Date.now() + day)
      }
    },
    { upsert: true }
  );
}
async function receive(req, res, accept, inbox, outbox) {
  res.locals.mcpPrivate = true;
  const ref = req.params.botRef;
  if (
    !/^[\w-]{24}$/.test(ref) ||
    !req.is("application/json") ||
    !Number.isSafeInteger(req.body?.update_id) ||
    req.body.update_id < 0 ||
    Buffer.byteLength(JSON.stringify(req.body)) > 262144
  )
    return res.sendStatus(400);
  const bot = await Bot.findById(ref).select("+hook +challenge +token +store +apiRules").lean();
  if (!bot || bot.origin !== origin() || !equal(req.get("X-Telegram-Bot-Api-Secret-Token"), unwrap(bot.hook)))
    return res.sendStatus(403);
  const key = hash("update", bot.account, req.body.update_id);
  // Persist a receipt only after processing. A retry can recover a claim
  // abandoned by a crashed process without replaying a completed update.
  const lease = id();
  const claim = await Inbox.updateOne(
    { _id: key, state: "handling", updatedAt: { $lt: new Date(Date.now() - 60000) } },
    { $set: { bot: ref, revision: lease, state: "handling", expires: new Date(Date.now() + 2 * day) } },
    { upsert: true }
  ).catch(error => {
    if (error.code !== 11000) throw error;
  });
  if (!claim) {
    if (await Inbox.exists({ _id: key, state: "received" })) return res.sendStatus(200);
    return res.set("Retry-After", "5").sendStatus(503);
  }
  const filter = { _id: key, revision: lease, state: "handling" };
  try {
    await route(bot, req.body, accept, inbox);
    await capture(bot, req.body, outbox);
    await Inbox.updateOne(filter, { $set: { state: "received" } });
  } catch (error) {
    await Inbox.deleteOne(filter);
    throw error;
  }
  return res.sendStatus(200);
}
// A provider-side webhook transfer or an OTP reconfiguration invalidates the
// registration. Cache only successful checks and still reauthorize before POST.
async function beforeDelivery(bot, endpoint) {
  if (ownership.account(ownership.loginToken()) === bot.account) {
    await disable(bot, "conflict");
    return "revoked";
  }
  if (bot.checkedAt && Date.now() - bot.checkedAt.getTime() < 60000) return;
  const status = await provider.call(unwrap(bot.token), "getWebhookInfo");
  if (status.error === "401" || (status.result && !matches(status.result, endpoint, bot))) {
    await disable(bot, status.error || "conflict");
    return "revoked";
  }
  if (!status.result) return "network";
  await Bot.updateOne({ _id: bot._id, revision: bot.revision }, { $set: { checkedAt: new Date() } });
}
async function prepare(who, token, expected) {
  await validateBot(who, token);
  const previous = await info(token);
  check(!previous.url || previous.url === expected, "conflict");
  await ownership.reserve("core", token);
}
module.exports = { prepare, activate, canBind, normalize, receive, beforeDelivery };
