"use strict";
const { Bot, Target } = require("../../models/TelegramBot");
const { Message, Watch, Thread, Campaign } = require("../../models/TelegramStore");
const Ticket = require("../../models/SupportTicket");
const Product = require("../../models/CommerceProduct");
const { unwrap, wrap, hash, day, sensitive } = require("../zaloBot/common");
const { call, customer, record, user } = require("./access");
function quiet(bot, now = Date.now()) {
  const h = new Date(now + 7 * 3600000).getUTCHours();
  const a = bot.quietStart,
    b = bot.quietEnd;
  return a >= 0 && b >= 0 && (a > b ? h >= a || h < b : h >= a && h < b);
}
async function queue(bot, target, kind, ref, text, campaign, optedInAt) {
  const key = hash(bot._id, target, kind, ref);
  await Message.updateOne(
    { _id: key },
    {
      $setOnInsert: {
        bot: bot._id,
        kind,
        revision: bot.revision,
        body: wrap({ target, text, optedInAt }),
        campaign,
        due: new Date(),
        state: "queued",
        attempts: 0,
        expires: new Date(Date.now() + day)
      }
    },
    { upsert: true }
  );
}
async function expand(bot) {
  const b = bot._id,
    live = bot.store.live;
  if (live.campaigns) {
    const job = await Campaign.findOne({
      bot: b,
      state: "scheduled",
      due: { $lte: new Date() },
      expires: { $gt: new Date() }
    }).lean();
    if (job) {
      const targets = await Target.find({
        bot: b,
        kind: "PRIVATE",
        state: "active",
        storeAlerts: true,
        storeConsentAt: { $lte: job.createdAt },
        _id: { $gt: job.cursor }
      })
        .sort({ _id: 1 })
        .limit(20)
        .lean();
      for (const t of targets) await queue(bot, t._id, "campaign", job._id, unwrap(job.text), job._id);
      await Campaign.updateOne(
        { _id: job._id, state: "scheduled", cursor: job.cursor },
        { $set: targets.length ? { cursor: targets.at(-1)._id } : { state: "expanded" } }
      );
    }
  }
  if (live.tickets) {
    const threads = await Thread.find({ bot: b, expires: { $gt: new Date() } })
      .sort({ updatedAt: 1 })
      .limit(10)
      .lean();
    for (const t of threads) {
      const target = await Target.findOne({ _id: t.target, state: "active", bot: b }).lean();
      const ticket =
        target && (await Ticket.findOne({ _id: t.ticket, owner: target.owner }).select("messages status").lean());
      if (!ticket) {
        await Thread.deleteOne({ _id: t._id });
        continue;
      }
      let cursor = t.cursor;
      for (const m of ticket.messages.filter(m => m.kind === "staff" && m.at > t.cursor)) {
        const safe = sensitive.test(m.text)
          ? "Xem phản hồi trên website / Open your ticket on the website"
          : m.text.slice(0, 1800);
        await queue(
          bot,
          t.target,
          "support",
          String(m._id),
          "#" + String(t.ticket).slice(-8) + " · " + safe,
          null,
          t.createdAt.getTime()
        );
        cursor = m.at;
      }
      if (["closed", "resolved"].includes(ticket.status)) await Thread.deleteOne({ _id: t._id });
      else await Thread.updateOne({ _id: t._id }, { $max: { cursor } });
    }
  }
  if (live.stock) {
    for (const watch of await Watch.find({ bot: b, expires: { $gt: new Date() } })
      .sort({ updatedAt: 1 })
      .limit(8)
      .lean()) {
      const p = await Product.findOne({
        _id: watch.product,
        active: true,
        _trash: { $exists: false },
        sku: { $in: live.offers.map(o => o.sku) },
        availableUnits: { $gt: 0 },
        $or: [{ stockUntil: null }, { stockUntil: { $gt: new Date() } }]
      }).lean();
      if (!p || (p.holds || []).filter(h => h.until > Date.now()).length >= p.availableUnits) {
        await Watch.updateOne({ _id: watch._id }, { $set: { updatedAt: new Date() } });
        continue;
      }
      await queue(
        bot,
        watch.target,
        "stock",
        watch._id + watch.createdAt.getTime(),
        p.name + " · /shop",
        null,
        watch.createdAt.getTime()
      );
      await Watch.deleteOne({ _id: watch._id });
    }
  }
}
async function send(bot) {
  const row = await Message.findOneAndUpdate(
    { bot: bot._id, state: "queued", due: { $lte: new Date() }, expires: { $gt: new Date() } },
    { $set: { state: "sending" }, $inc: { attempts: 1 } },
    { sort: { due: 1 }, returnDocument: "after" }
  ).lean();
  if (!row) return;
  const data = unwrap(row.body);
  const target = await Target.findOne({ _id: data.target, bot: bot._id, state: "active", kind: "PRIVATE" })
    .select("+chat")
    .lean();
  const chat = target && unwrap(target.chat);
  const guard = async () => {
    if (
      !target ||
      bot.revision !== row.revision ||
      !(await Bot.exists({ _id: bot._id, "store.release": bot.store.release, "store.paused": false }))
    )
      return false;
    const fresh = (await customer(bot, chat)).target;
    if (fresh?._id !== data.target || fresh.storeStoppedAt >= row.createdAt) return false;
    if (data.optedInAt && fresh.storeStoppedAt >= data.optedInAt) return false;
    const { can } = require("../adminPermissions");
    const owner = await user(bot.owner);
    if (!owner) return false;
    if (row.kind === "campaign")
      return (
        can(owner, "telegram.groups.send") &&
        bot.store.live.campaigns &&
        fresh.storeAlerts &&
        !!(await Campaign.exists({
          _id: row.campaign,
          state: { $in: ["scheduled", "expanded"] },
          createdAt: { $gte: fresh.storeConsentAt }
        }))
      );
    return row.kind === "stock"
      ? bot.store.live.stock && can(owner, "commerce.read")
      : bot.store.live.tickets && can(owner, "support.write");
  };
  const outcome = await call(
    bot,
    "sendMessage",
    { chat_id: chat, text: data.text, protect_content: true, link_preview_options: { is_disabled: true } },
    guard
  );
  const retry = outcome.error === "429" && row.attempts < 4 && outcome.retryAfter > 0;
  const state = retry ? "queued" : outcome.error || "accepted";
  await Message.updateOne(
    { _id: row._id },
    retry
      ? { $set: { state, due: new Date(Date.now() + outcome.retryAfter * 1000) } }
      : { $set: { state }, $unset: { body: 1 } }
  );
  await record(bot, row.kind, state, row._id);
}
let next = 0;
async function tick() {
  if (Date.now() < next) return;
  next = Date.now() + 4000;
  const bots = await Bot.find({
    purpose: "storefront",
    verified: true,
    active: true,
    "store.paused": false,
    "store.live": { $exists: true }
  })
    .select("+token +store")
    .lean();
  if (!bots.length) return;
  await Message.updateMany(
    { state: "sending", updatedAt: { $lt: new Date(Date.now() - 60000) } },
    { $set: { state: "unknown" }, $unset: { body: 1 } }
  );
  for (const bot of bots) {
    try {
      await expand(bot);
      if (!quiet(bot)) await send(bot);
    } catch {
      await record(bot, "worker", "failed");
    }
  }
}
module.exports = { tick, quiet, queue, send, expand };
