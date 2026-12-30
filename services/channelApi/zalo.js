"use strict";
const { Bot, Target } = require("../../models/Zalo");
const { can } = require("../adminPermissions");
const { origin } = require("../loginMethodsSettings");
const { z, ref, hash, message, unwrap, parse, check } = require("../zaloBot/common");
const { change } = require("../zaloBot/signals");
const links = require("../zaloBot/links");
const provider = require("../zaloBot/provider");
const outbox = require("../zaloBot/outbox");
const files = require("../zaloBot/media");
const admin = require("../zaloBot/adminMessage");

const sends = {
  sendMessage: { text: message },
  sendPhoto: { media: provider.attachment, text: message.optional() },
  sendFile: { media: provider.attachment, text: message.optional() },
  sendVoice: { media: provider.attachment },
  sendSticker: { sticker: z.string().regex(/^[\w-]{1,80}$/) },
  sendChatAction: {}
};
async function resolve(actor, account) {
  const has = key => can(actor, "zalo." + key);
  check(["read", "write", "bots.manage", "audit.read"].every(has), "unavailable", 403);
  const bot = await Bot.findOne({ _id: parse(ref, account), owner: actor._id })
    .select("+token +hook")
    .lean();
  check(bot && bot.origin === origin(), "unavailable", 404);
  const methods = ["getMe", "getWebhookInfo", "testWebhook", "setWebhook"];
  if (can(actor, "secrets.write")) {
    methods.push("deleteWebhook");
    if (!bot.active && has("messages.read")) methods.push("getUpdates");
  }
  if (links.current(bot) && has("groups.send")) methods.push(...Object.keys(sends));
  return {
    methods,
    key: bot._id,
    revision: hash(bot.revision, bot.account, bot.token, bot.hook, bot.active, bot.verified, methods),
    secrets: [unwrap(bot.token), unwrap(bot.hook)],
    bot
  };
}
async function send(bot, method, params) {
  const { target: id, ...input } = parse(z.strictObject({ target: ref, ...sends[method] }), params);
  const scope = { _id: id, owner: bot.owner, bot: bot._id, state: "active" };
  const target = await Target.findOne(scope).select("+chat").lean();
  check(target && links.current(bot), "targetInactive");
  const preview = { destination: target.alias };
  if (input.media) {
    const { format, base64 } = input.media;
    const bytes = Buffer.byteLength(base64, "base64");
    check(bytes <= 2 * 1024 * 1024, "apiFileLimit", 400);
    check(files.family(format) === method.slice(4).toLowerCase(), "fileInvalid", 400);
    if (method === "sendPhoto") await files.adminPhoto(input.media);
    else provider.media(input.media);
    Object.assign(preview, { format, bytes });
  }
  if (input.text) preview.text = input.text;
  if (input.sticker) preview.sticker = input.sticker;
  if (method !== "sendChatAction") admin.content(input);
  return {
    preview,
    binding: [target.revision, target.chatKey],
    async run(fresh, eventId) {
      const guard = async () => (await fresh()) && !!(await Target.exists({ ...scope, revision: target.revision }));
      if (method === "sendChatAction") {
        check(
          await outbox.count(
            "typing." + id + "." + Math.floor(Date.now() / 60000),
            Math.min(12, bot.groupRate),
            new Date(Date.now() + 120000)
          ),
          "rateLimited",
          429
        );
        const reply = await provider.call(
          unwrap(bot.token),
          method,
          { chat_id: unwrap(target.chat), action: "typing" },
          undefined,
          guard
        );
        check(reply.result, "apiResponse", 502);
        return { ok: true };
      }
      const prepared = await admin.prepare(bot.owner, input, { requireScan: true });
      check(await guard(), "stale");
      const result = await outbox.record({ bot, target, source: "admin", eventId, ...prepared });
      change(bot.owner);
      return result;
    }
  };
}
async function plan({ bot, methods }, method, params) {
  check(methods.includes(method), "invalid", 400);
  if (Object.hasOwn(sends, method)) return send(bot, method, params);
  parse(z.strictObject({}), params);
  return {
    preview: { bot: bot.name, active: bot.active },
    changesRevision: ["setWebhook", "testWebhook", "deleteWebhook"].includes(method),
    async run(guard) {
      if (method === "deleteWebhook" || method === "getUpdates") {
        const result = await links.detached(bot, method === "getUpdates", guard);
        if (method === "deleteWebhook") {
          await outbox.cancel({ bot: bot._id });
          change(bot.owner);
          return { removed: true };
        }
        return result;
      }
      if (method === "setWebhook" || method === "testWebhook") {
        check(
          await outbox.count(
            "check." + bot._id + "." + Math.floor(Date.now() / 60000),
            3,
            new Date(Date.now() + 120000)
          ),
          "rateLimited",
          429
        );
        const result = await links.activate(bot, false, method === "testWebhook", guard);
        change(bot.owner);
        return result;
      }
      const reply = await provider.call(unwrap(bot.token), method, {}, undefined, guard);
      if (method === "getWebhookInfo") {
        const endpoint = reply.missingWebhook ? "" : reply.result?.url;
        check(typeof endpoint === "string", "apiResponse", 502);
        return { configured: !!endpoint, matches: endpoint === links.url(bot) };
      }
      const info = reply.result;
      check(typeof info?.id === "string" && hash(info.id) === bot.account, "badToken");
      return { ...links.profile(info), canJoinGroups: info.can_join_groups === true };
    }
  };
}
module.exports = { channel: "zalo", resolve, plan };
