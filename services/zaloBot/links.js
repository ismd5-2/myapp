"use strict";
const { forChannels } = require("./channels");
const { randomBytes } = require("node:crypto");
const { validation, id, hash, equal, wrap, unwrap, day } = require("./common");
const providerByChannel = require("./provider");
const inboxByChannel = require("./inbox");
const { origin } = require("../loginMethodsSettings");
const telegramHooks = require("../telegramBot/hooks");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Bot, Target, Pin, Inbox } = models;
  const { check, parse } = validation(channel);
  const provider = select(providerByChannel);
  const inbox = select(inboxByChannel);
  const code = () => randomBytes(15).toString("hex");
  const current = bot => bot && bot.active && bot.verified && bot.origin === origin();
  const own = (bot, owner) => String(bot.owner) === String(owner);
  const url = bot =>
    bot.origin + "/api/integrations/" + (channel === "telegram" ? "telegram-bot" : channel) + "/webhook/" + bot._id;
  function readResult(reply) {
    const { result, error } = reply;
    check(error !== "network", "network", 503);
    check(error !== "401", "badToken");
    check(error !== "429", "rateLimited", 429);
    check(!error && result && typeof result === "object" && !Array.isArray(result), "apiResponse", 502);
    return result;
  }
  const profile = info => ({
    accountName:
      typeof info.account_name === "string" && /^[\p{L}\p{N} ._-]{1,80}$/u.test(info.account_name)
        ? info.account_name
        : null,
    accountType:
      typeof info.account_type === "string" && /^[a-zA-Z_]{1,30}$/.test(info.account_type) ? info.account_type : null
  });
  const updated = info =>
    Number.isSafeInteger(info?.updated_at) && info.updated_at > 0 && info.updated_at < 9e12
      ? new Date(info.updated_at)
      : null;
  async function detached(bot, poll, guard) {
    check(channel === "zalo" && bot.origin === origin() && (!poll || !bot.active));
    const token = unwrap(bot.token);
    const who = readResult(await provider.call(token, "getMe", {}, undefined, guard));
    check(typeof who.id === "string" && hash(who.id) === bot.account, "badToken");
    const info = await provider.call(token, "getWebhookInfo", {}, undefined, guard);
    const previous = info.missingWebhook ? "" : readResult(info).url;
    const filter = { _id: bot._id, owner: bot.owner, revision: bot.revision };
    if (poll) {
      check(previous === "" && (await Bot.exists({ ...filter, active: false })), "conflict");
      const response = await provider.call(token, "getUpdates", { timeout: "3" }, undefined, guard);
      if (response.error === "408") return { sample: "empty" };
      const event = readResult(response).event_name;
      return {
        sample: /^message\.(text|image|voice|file|link|sticker|unsupported)\.received$/.test(event) ? event : "empty"
      };
    }
    check(previous === url(bot), "conflict");
    const response = await provider.call(
      token,
      "deleteWebhook",
      {},
      undefined,
      async () => (!guard || (await guard())) && Bot.exists(filter)
    );
    check(response.result && response.result.url === "", "apiResponse", 502);
    check(
      (
        await Bot.updateOne(filter, {
          $set: {
            ...profile(who),
            hookUpdated: updated(response.result),
            hookHint: null,
            active: false,
            verified: false,
            mcp: false,
            diagnostic: "disabled",
            hook: wrap(code()),
            revision: id()
          }
        })
      ).matchedCount
    );
    await inbox.cancel({ bot: bot._id });
    return {};
  }
  async function save(owner, name, token, replace, storefront) {
    const base = origin();
    check(/^https:\/\//.test(base), "https");
    const result = readResult(await provider.call(token, "getMe"));
    if (channel === "telegram") {
      if (replace) check(await Bot.exists({ _id: replace, owner, account: hash(result.id) }));
      await telegramHooks.prepare(result, token, replace ? url({ _id: replace, origin: base }) : null);
    } else check(typeof result.id === "string" && result.id.length > 0, "badToken");
    const fields = {
      name,
      ...(channel === "zalo" && { ...profile(result), hookUpdated: null, hookHint: null }),
      ...(channel === "telegram" && {
        username: result.username,
        checkedAt: null,
        challenge: null,
        challengeUntil: null
      }),
      token: wrap(token),
      hook: wrap(code()),
      origin: base,
      revision: id(),
      groups: result.can_join_groups === true,
      active: false,
      mcp: false,
      verified: false,
      diagnostic: "disabled"
    };
    if (replace) {
      const row = await Bot.findOneAndUpdate(
        { _id: replace, owner, account: hash(result.id) },
        { $set: fields },
        { returnDocument: "after" }
      ).lean();
      check(row);
      await inbox.cancel({ bot: row._id });
      await Target.deleteMany({ bot: row._id, botRevision: { $ne: row.revision } });
      return;
    }
    check(!(await Bot.exists({ account: hash(result.id) })), "already");
    await Bot.create({
      ...fields,
      ...(channel === "telegram" && storefront && { purpose: "storefront" }),
      _id: id(),
      owner,
      account: hash(result.id),
      limit: 3000,
      groupRate: 3,
      daily: 30,
      actions: [],
      privateLink: channel === "telegram" && !!storefront,
      language: "vi",
      fallback: "none",
      quietStart: -1,
      quietEnd: -1,
      cpu: 90,
      ram: 90,
      disk: 90
    });
  }
  async function activate(bot, takeover = false, test = false, guard) {
    check(bot.origin === origin(), "origin");
    const token = unwrap(bot.token),
      endpoint = url(bot);
    if (channel === "telegram") return telegramHooks.activate(bot, endpoint, test);
    const info = await provider.call(token, "getWebhookInfo", {}, undefined, guard);
    const previous = info.missingWebhook ? "" : readResult(info).url;
    check(typeof previous === "string", "apiResponse", 502);
    check(!test || previous, "webhookMissing");
    check(!previous || previous === endpoint || (!test && takeover), "conflict");
    const who = readResult(await provider.call(token, "getMe", {}, undefined, guard));
    check(typeof who.id === "string" && hash(who.id) === bot.account, "badToken");
    const reply = test
      ? await provider.call(token, "testWebhook", {}, undefined, guard)
      : await provider.call(token, "setWebhook", { url: endpoint, secret_token: unwrap(bot.hook) }, undefined, guard);
    const proof = test ? reply.result : reply.result?.verification;
    const verified = proof?.ok === true;
    const diagnostic = verified
      ? "ok"
      : reply.error || (/^webhook\.[\w.]{1,44}$/.test(proof?.outcome) ? proof.outcome : "unknown");
    const update = await Bot.updateOne(
      { _id: bot._id, revision: bot.revision },
      {
        $set: {
          verified,
          active: verified,
          ...profile(who),
          hookUpdated: updated(test ? info.result : reply.result),
          hookHint: require("../mcp/chatText").safeIncoming(proof?.hint)?.slice(0, 240) || null,
          groups: who.can_join_groups === true,
          diagnostic,
          tested: new Date(),
          ...(!verified ? { mcp: false } : {}),
          ...(!verified ? { revision: id() } : {})
        }
      }
    );
    check(update.matchedCount);
    return { verified, diagnostic };
  }
  async function pin(bot, owner, kind, alias) {
    check(current(bot));
    let senderKey;
    if (kind === "GROUP") {
      check(own(bot, owner) && bot.groups, "groupUnavailable");
      const user = await Target.findOne({ owner, bot: bot._id, kind: "PRIVATE", state: "active" }).lean();
      check(user, "privateFirst");
      senderKey = user.senderKey;
    } else {
      check(own(bot, owner) || bot.privateLink, "unavailable", 403);
      check(!(await Target.exists({ owner, bot: bot._id, kind })), "already");
    }
    const value = code(),
      expires = new Date(Date.now() + 300000);
    await Pin.deleteMany({ owner, bot: bot._id, kind });
    await Pin.create({
      _id: hash(value),
      owner,
      bot: bot._id,
      kind,
      revision: bot.revision,
      senderKey,
      alias,
      expires
    });
    return {
      command:
        (kind === "PRIVATE" ? "/link " : channel === "telegram" ? "/bind@" + bot.username + " " : "/bind ") + value,
      expires
    };
  }
  async function bind(bot, msg) {
    const { kind, from, chat, text } = msg;
    const match = /^\/(link|bind) ([0-9a-f]{30})$/.exec(text);
    if (!match || (match[1] === "bind") !== (kind === "GROUP")) return;
    const senderKey = hash(bot._id, from);
    const ticket = await Pin.findOneAndDelete({
      _id: hash(match[2]),
      bot: bot._id,
      kind,
      revision: bot.revision,
      expires: { $gt: new Date() },
      ...(kind === "GROUP" ? { senderKey } : {})
    }).lean();
    if (!ticket || !current(bot)) return;
    if (kind === "GROUP") {
      if (
        !bot.groups ||
        !own(bot, ticket.owner) ||
        !(await Target.exists({ bot: bot._id, owner: ticket.owner, kind: "PRIVATE", state: "active", senderKey }))
      )
        return;
    } else if (!own(bot, ticket.owner) && !bot.privateLink) return;
    const target = {
      _id: id(),
      bot: bot._id,
      owner: ticket.owner,
      kind,
      alias: ticket.alias,
      chat: wrap(chat),
      chatKey: hash(bot._id, chat),
      sender: wrap(from),
      senderKey,
      state: "paired",
      revision: id(),
      botRevision: bot.revision,
      expires: new Date(Date.now() + 600000),
      topics: []
    };
    if (channel === "telegram" && kind === "GROUP") {
      if (!(await telegramHooks.canBind(bot, chat, from))) return;
      target.roomKey = hash(bot._id, chat.split(":")[0]);
    }
    await Target.create(target);
    return ticket.owner;
  }
  async function confirm(bot, target, value) {
    check(current(bot) && target.botRevision === bot.revision && target.expires > new Date());
    const proof = await models.Delivery.findOne({
      _id: target.proofId,
      source: "proof",
      target: target._id,
      state: "accepted"
    }).lean();
    check(proof && equal(target.proof, hash(value)), "proofInvalid");
    const result = await Target.updateOne(
      {
        _id: target._id,
        state: "paired",
        revision: target.revision,
        proof: target.proof,
        expires: { $gt: new Date() }
      },
      {
        $set: { state: "active", verifiedAt: new Date(), revision: id() },
        $unset: { expires: 1, proof: 1, proofId: 1 }
      }
    );
    check(result.matchedCount);
  }
  async function unlink(target) {
    const result = await Target.deleteOne({ _id: target._id, owner: target.owner, revision: target.revision });
    check(result.deletedCount === 1);
    await inbox.unlink(target);
    if (target.kind === "PRIVATE") {
      await Pin.deleteMany({ bot: target.bot, owner: target.owner });
      await Target.deleteMany({ bot: target.bot, owner: target.owner, kind: "GROUP", senderKey: target.senderKey });
    }
  }
  async function receive(req, res, accept, outbox) {
    if (channel === "telegram") return telegramHooks.receive(req, res, accept, inbox, outbox);
    res.locals.mcpPrivate = true;
    const ref = req.params.botRef;
    if (
      !/^[\w-]{24}$/.test(ref) ||
      !req.is("application/json") ||
      Buffer.byteLength(JSON.stringify(req.body || {})) > 32768
    )
      return res.sendStatus(400);
    const bot = await Bot.findById(ref).select("+hook").lean();
    if (!bot || bot.origin !== origin() || !equal(req.get("X-Bot-Api-Secret-Token"), unwrap(bot.hook)))
      return res.sendStatus(403);
    const { message: m, event_name: event } = req.body || {};
    // Probes have no usable message. They are authenticated even during setWebhook.
    if (
      !current(bot) ||
      !m ||
      typeof event !== "string" ||
      !/^message\.[a-z_]+\.received$/.test(event) ||
      m.from?.is_bot !== false
    )
      return res.sendStatus(200);
    const kind = m.chat?.chat_type;
    if (
      !["GROUP", "PRIVATE"].includes(kind) ||
      ![m.message_id, m.chat?.id, m.from?.id].every(v => typeof v === "string" && v.length && v.length <= 256)
    )
      return res.sendStatus(400);
    if (event !== "message.text.received") {
      if (bot.mcp && accept) await accept(bot, m, null);
      return res.sendStatus(200);
    }
    if (typeof m.text !== "string" || m.text.length > 2000) return res.sendStatus(200);
    const value = m.text.trim().replace(/^@[^/\n]{1,80}\s+\//, "/");
    // Keep local commands, pairing and operational traffic separate from AI.
    if (bot.mcp && accept && (!value.startsWith("/") || (kind === "PRIVATE" && /^\/ai (?:on|off)$/.test(value)))) {
      await accept(bot, m, value);
      return res.sendStatus(200);
    }
    if (
      !/^\/(?:link|bind|status|tasks|ci|deploy|vps|backup|security|stats|errors|ask|help)(?: |$)/.test(value) ||
      (value.startsWith("/ask ") && !bot.ask) ||
      (kind === "GROUP" && !value.startsWith("/bind "))
    )
      return res.sendStatus(200);
    const key = hash(ref, m.chat.id, m.message_id);
    await Inbox.updateOne(
      { _id: key },
      {
        $setOnInsert: {
          bot: ref,
          revision: bot.revision,
          body: wrap({ kind, chat: m.chat.id, from: m.from.id, text: value }),
          state: "queued",
          expires: new Date(Date.now() + day)
        }
      },
      { upsert: true }
    ).catch(e => {
      if (e.code !== 11000) throw e;
    });
    return res.sendStatus(200);
  }
  const beforeDelivery = bot => telegramHooks.beforeDelivery(bot, url(bot));
  return { profile, detached, pin, bind, confirm, unlink, receive, save, activate, current, url, own, beforeDelivery };
});
