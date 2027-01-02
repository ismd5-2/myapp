"use strict";
const { hash, wrap, unwrap, day, sensitive, validation, z } = require("../../zaloBot/common");
const { Bot, Target } = require("../../../models/TelegramBot");
const { change } = require("../../zaloBot/signals").telegram;
const { user } = require("../access");
const { Record, scope } = require("./records");
const { schema, allowed } = require("./catalog");
const { check } = validation("telegram");
const automation = z.strictObject({
  enabled: z.boolean(),
  rules: z
    .array(
      z.strictObject({
        event: z.enum(schema.updates),
        match: z.string().trim().max(120),
        action: z.enum(["mark", "reply", "notify"]),
        target: z
          .string()
          .regex(/^[\w-]{24}$/)
          .optional(),
        text: z.string().trim().max(1000)
      })
    )
    .max(20)
});
function config(x) {
  const r = automation.safeParse(x);
  check(r.success, "invalid", 400);
  for (const rule of r.data.rules) {
    check(!sensitive.test(rule.match) && !sensitive.test(rule.text), "invalid", 400);
    if (rule.action !== "mark")
      check(rule.target && rule.text && !/https?:\/\/|www\./i.test(rule.text), "invalid", 400);
    if (rule.action === "reply")
      check(rule.event === "message" && rule.match && !rule.match.startsWith("/"), "invalid", 400);
  }
  return r.data;
}
function classify(body) {
  const list = schema.updates.filter(k => Object.hasOwn(body, k));
  if (list.length !== 1) return null;
  const name = list[0],
    v = body[name];
  return v && typeof v === "object" && !Array.isArray(v) ? name : null;
}
// Explicit opt in. Do not store entire webhook bodies, nested replies, OTP, credentials or payments.
function project(body, name) {
  const v = body[name],
    msg = name === "callback_query" ? v.message : v;
  const out = { update_id: body.update_id, event: name };
  const value = v.text || v.caption || v.query || (name === "callback_query" ? v.data : undefined);
  if (
    typeof value === "string" &&
    !sensitive.test(value) &&
    !/^\/(?:verify|bind|link|start|ai|ask|stop|otp)(?:@|\s|$)/i.test(value)
  )
    out.text = value.slice(0, 4096);
  const fields = {
    chat_id: msg?.chat?.id,
    chat_type: msg?.chat?.type,
    from_id: v.from?.id || v.user?.id,
    user_id: v.new_chat_member?.user?.id,
    message_id: msg?.message_id,
    message_thread_id: msg?.message_thread_id,
    business_connection_id: v.business_connection_id || (name === "business_connection" ? v.id : undefined),
    chat_join_request_query_id: v.query_id,
    query_id: name.endsWith("_query") ? v.id : undefined,
    inline_message_id: v.inline_message_id,
    guest_query_id: v.guest_query_id,
    poll_id: v.poll_id || (name === "poll" ? v.id : undefined),
    status: v.new_chat_member?.status,
    message_ids: v.message_ids,
    option_ids: v.option_ids,
    date: v.date
  };
  for (const [key, x] of Object.entries(fields)) {
    if ((typeof x === "string" && x.length <= 256 && !sensitive.test(x)) || Number.isSafeInteger(x)) out[key] = x;
    if (Array.isArray(x)) out[key] = x.filter(Number.isSafeInteger).slice(0, 100);
  }
  for (const k of [
    "photo",
    "audio",
    "document",
    "video",
    "voice",
    "animation",
    "video_note",
    "sticker",
    "live_photo"
  ]) {
    const file = Array.isArray(v[k]) ? v[k].at(-1) : v[k];
    if (typeof file?.file_id === "string" && /^[\w-]{1,512}$/.test(file.file_id)) {
      out.file_id = file.file_id;
      out.media = k;
      break;
    }
  }
  return out;
}
function matchRule(rule, event) {
  return (
    rule.event === event.event &&
    (!rule.match || event.text?.normalize("NFC").toLowerCase() === rule.match.normalize("NFC").toLowerCase())
  );
}
async function dispatch(bot, event, key, rule, outbox) {
  if (!rule || rule.action === "mark") return rule ? "flagged" : "received";
  const actor = await user(bot.owner);
  if (
    actor?.role !== "admin" ||
    !(await Bot.exists({
      _id: bot._id,
      owner: bot.owner,
      active: true,
      verified: true,
      revision: bot.revision,
      apiVersion: bot.apiVersion
    }))
  )
    return "skipped";
  const target = await Target.findOne({ _id: rule.target, bot: bot._id, owner: bot.owner, state: "active" })
    .select("+chat")
    .lean();
  if (!target) return "skipped";
  if (rule.action === "reply") {
    if (bot.purpose === "storefront" || event.event !== "message" || !event.from_id || !event.message_id)
      return "skipped";
    const dest = String(event.chat_id) + (event.message_thread_id ? ":" + event.message_thread_id : "");
    if (unwrap(target.chat) !== dest) return "skipped";
  }
  if (!outbox) return "skipped";
  if (
    !(await outbox.count(
      "apiRule." + bot._id + "." + Math.floor(Date.now() / 60000),
      10,
      new Date(Date.now() + 120000)
    ))
  )
    return "limited";
  const row = await outbox.record({
    bot,
    target,
    source: "admin",
    eventId: key,
    topic: "text",
    payload: { text: rule.text }
  });
  return row?.state || "queued";
}
async function capture(bot, body, outbox) {
  if (!bot.apiCapture || !bot.active || !bot.verified) return;
  const name = classify(body);
  if (!name || !allowed(bot).includes(name)) return;
  const source = body[name];
  if (
    source.successful_payment ||
    source.refunded_payment ||
    source.passport_data ||
    source.has_protected_content ||
    source.message?.has_protected_content
  )
    return;
  if (
    name === "message" &&
    (/^\/(?:link|verify|bind|otp|ai|ask|start|stop)(?:@|\s|$)/i.test(body.message.text || "") ||
      body.message.from?.is_bot)
  )
    return;
  const event = project(body, name);
  const key = hash("tg-api", bot._id, body.update_id);
  const rule = bot.apiRules && unwrap(bot.apiRules).find(r => matchRule(r, event));
  try {
    await Record.create({
      ...scope(bot, "inbox"),
      _id: key,
      name,
      status: "received",
      payload: wrap(event),
      expires: new Date(Date.now() + day)
    });
  } catch (e) {
    if (e.code === 11000) return;
    throw e;
  }
  if (rule) {
    const status = await dispatch(bot, event, key, rule, outbox).catch(() => "failed");
    await Record.updateOne({ _id: key }, { $set: { status } });
  }
  change(bot.owner);
}
module.exports = { classify, project, config, capture, matchRule };
