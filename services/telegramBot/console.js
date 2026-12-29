"use strict";
const { Bot, Target } = require("../../models/TelegramBot");
const { Payment, Event, Campaign, Message } = require("../../models/TelegramStore");
const Product = require("../../models/CommerceProduct");
const { can } = require("../adminPermissions");
const { validation, ref, id, day, unwrap, wrap } = require("../zaloBot/common");
const { validate, change, defaults, renderText, makeKeyboard } = require("./menu");
const { call, record } = require("./access");
const stars = require("./stars");
const { check, parse } = validation("telegram");
const ops = {
  draft: "menus.edit",
  publish: "menus.publish",
  restore: "menus.publish",
  pause: "store.manage",
  resume: "store.manage",
  test: "menus.test",
  campaign: "store.manage",
  cancel: "store.manage",
  inventory: "store.manage",
  refund: "payments.refund",
  reconcile: "payments.reconcile",
  resolve: "payments.reconcile"
};
const requireGrant = (req, grant) => check(can(req.user, grant), "unavailable", 403);
async function owned(req, key) {
  const bot = await Bot.findOne({ _id: parse(ref, key), owner: req.user._id, purpose: "storefront" })
    .select("+store +token")
    .lean();
  check(bot, "unavailable", 404);
  return bot;
}
async function read(req) {
  const bot = await owned(req, req.params.bot);
  const scope = { bot: bot._id };
  const s = bot.store || {};
  const permissions = Object.keys(ops).filter(
    op => can(req.user, "telegram.write") && can(req.user, "telegram." + ops[op])
  );
  const finance = can(req.user, "commerce.read") && permissions.includes("reconcile");
  const reports = can(req.user, "telegram.audit.read");
  const pending = ["paid_pending_fulfillment", "review", "refund_pending"];
  const outstanding = finance ? await Payment.countDocuments({ ...scope, state: { $in: pending } }) : 0;
  const payments = finance
    ? await Payment.aggregate([
        { $match: scope },
        { $project: { amount: 1, state: 1, createdAt: 1, pending: { $in: ["$state", pending] } } },
        { $sort: { pending: -1, createdAt: -1 } },
        { $limit: 50 }
      ])
    : [];
  const totals = finance
    ? await Payment.aggregate([
        { $match: scope },
        { $group: { _id: "$state", count: { $sum: 1 }, stars: { $sum: "$amount" } } }
      ])
    : [];
  const events = reports ? await Event.find(scope).sort({ createdAt: -1 }).limit(25).lean() : [];
  const counts = reports
    ? await Event.aggregate([
        { $match: { ...scope, createdAt: { $gte: new Date(Date.now() - 7 * day) } } },
        { $group: { _id: "$kind", count: { $sum: 1 } } }
      ])
    : [];
  const activity = (kind, status = "accepted") => ({
    $sum: { $cond: [{ $and: [{ $eq: ["$kind", kind] }, { $eq: ["$status", status] }] }, 1, 0] }
  });
  const funnel = reports
    ? await Event.aggregate([
        { $match: { ...scope, release: { $gt: 0 }, createdAt: { $gte: new Date(Date.now() - 7 * day) } } },
        {
          $group: {
            _id: "$release",
            home: activity("home"),
            catalog: activity("catalog"),
            detail: activity("detail"),
            invoice: activity("invoice"),
            fulfilled: activity("payment", "fulfilled")
          }
        },
        { $sort: { _id: -1 } },
        { $limit: 10 }
      ])
    : [];
  const referrals =
    reports && s.live?.tracking
      ? await Target.aggregate([
          { $match: { ...scope, state: "active", kind: "PRIVATE", storeReferral: { $type: "string" } } },
          { $group: { _id: "$storeReferral", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 20 },
          { $lookup: { from: Target.collection.name, localField: "_id", foreignField: "_id", as: "source" } },
          { $unwind: "$source" },
          { $match: { "source.bot": bot._id, "source.state": "active", "source.storeCode": { $type: "string" } } },
          { $project: { _id: 0, code: "$source.storeCode", count: 1 } }
        ])
      : [];
  const campaigns = permissions.includes("campaign")
    ? await Campaign.find(scope).select("state due").sort({ createdAt: -1 }).limit(15).lean()
    : [];
  const stats = campaigns.length
    ? await Message.aggregate([
        { $match: { ...scope, campaign: { $in: campaigns.map(j => j._id) } } },
        { $group: { _id: { campaign: "$campaign", state: "$state" }, count: { $sum: 1 } } }
      ])
    : [];
  const products = can(req.user, "commerce.read")
    ? await Product.find({ active: true, kind: { $in: ["service", "digital"] }, _trash: { $exists: false } })
        .select("sku name kind availableUnits holds revision stockRevision stockUntil")
        .sort({ sku: 1 })
        .limit(200)
        .lean()
    : [];
  const audience = permissions.includes("campaign")
    ? await Target.countDocuments({ ...scope, kind: "PRIVATE", state: "active", storeAlerts: true })
    : 0;
  return {
    menu: s.draft || s.live || defaults(),
    live: s.live,
    version: s.version || 0,
    release: s.release || 0,
    history: s.history || [],
    paused: s.paused !== false,
    permissions,
    payments,
    outstanding,
    funnel,
    referrals,
    totals,
    events,
    counts,
    campaigns,
    stats,
    audience,
    products: products.map(({ holds, ...p }) => ({ ...p, held: holds?.filter(h => h.until > Date.now()).length || 0 }))
  };
}
function nextStore(s, input, menu) {
  const next = { ...s, version: input.version + 1 };
  if (input.op === "draft") next.draft = menu;
  if (input.op === "publish" || input.op === "restore") {
    next.history = [
      ...(s.live ? [{ release: s.release, menu: s.live, at: s.published }] : []),
      ...(s.history || [])
    ].slice(0, 5);
    next.release = (s.release || 0) + 1;
    next.published = new Date();
    next.live = menu;
    next.draft = menu;
    next.paused = s.paused ?? true;
    next.reason = input.reason;
  }
  if (input.op === "pause" || input.op === "resume") {
    next.paused = input.op === "pause";
    next.release = (s.release || 0) + 1;
  }
  return next;
}
async function write(req) {
  const input = parse(change, req.body);
  const { op, reason } = input;
  if (["refund", "resolve", "cancel", "inventory", "restore"].includes(op)) check(!!input.ref, "invalid", 400);
  requireGrant(req, "telegram.write");
  requireGrant(req, "telegram." + ops[op]);
  const bot = await owned(req, input.bot),
    b = bot._id,
    s = bot.store || {};
  check((s.version || 0) === input.version, "stale");
  if (["resolve", "refund", "inventory"].includes(op)) requireGrant(req, "commerce.write");
  if (["reconcile", "resolve"].includes(op)) requireGrant(req, "commerce.read");
  if (["campaign", "cancel", "test"].includes(op)) requireGrant(req, "telegram.groups.send");
  if (["publish", "restore", "resume", "refund", "inventory"].includes(op)) check(reason, "invalid", 400);
  await require("../audit").record(
    { user: { _id: req.user._id }, id: req.id },
    {
      action: "telegram.shop." + op,
      resource: "telegram",
      target: b,
      metadata: { version: input.version, reason: reason || "" }
    },
    { strict: true }
  );
  if (op === "refund") return stars.refund(bot, input.ref, reason);
  if (op === "reconcile") return stars.reconcile(bot, input.offset);
  if (op === "resolve") return stars.fulfill(bot, input.ref);
  if (op === "campaign") {
    check(
      s.live?.campaigns &&
        !s.paused &&
        input.text &&
        input.when >= Date.now() - 60000 &&
        input.when < Date.now() + 30 * day,
      "invalid",
      400
    );
    await Campaign.create({
      _id: id(),
      bot: b,
      text: wrap(input.text),
      due: new Date(input.when),
      expires: new Date(input.when + day),
      state: "scheduled",
      cursor: ""
    });
  } else if (op === "cancel") {
    check(input.ref);
    await Campaign.updateOne({ _id: input.ref, bot: b }, { $set: { state: "cancelled" } });
  } else if (op === "inventory") {
    const p = await Product.findOne({ sku: input.ref, active: true, _trash: { $exists: false } }).lean();
    check(
      p &&
        input.quantity != null &&
        input.quantity >= (p.holds || []).filter(h => h.until > Date.now()).length &&
        s.live?.stock &&
        s.live.offers.some(o => o.sku === p.sku),
      "invalid",
      400
    );
    check(String(p.stockRevision || 0) === input.text, "stale");
    const r = await Product.updateOne(
      { _id: p._id, revision: p.revision, stockRevision: p.stockRevision ?? { $exists: false } },
      {
        $set: {
          availableUnits: input.quantity,
          stockBot: b,
          stockSource: s.live.source || null,
          stockAt: new Date(),
          stockUntil: s.live.source ? new Date(Date.now() + 900000) : null,
          stockReceipt: null
        },
        $inc: { revision: 1, stockRevision: 1 }
      }
    );
    check(r.modifiedCount, "stale");
  } else {
    let menu;
    if (["publish", "draft", "restore", "test"].includes(op)) {
      const parsed = validate(
        op === "restore" ? s.history?.find(h => String(h.release) === input.ref)?.menu : input.menu,
        bot.origin
      );
      if (parsed.error) return { invalid: parsed.error };
      menu = parsed.data;
    }
    if (op === "test") {
      const target = await Target.findOne({ owner: bot.owner, bot: b, kind: "PRIVATE", state: "active" })
        .select("+chat")
        .lean();
      check(target, "privateFirst");
      const p = menu.pages.find(p => p.key === "home");
      const reply_markup = makeKeyboard(p.rows, {}, bot.language);
      for (const row of reply_markup.inline_keyboard)
        for (const button of row) {
          delete button.url;
          button.callback_data = "test_" + require("../zaloBot/common").id();
        }
      const r = await call(bot, "sendMessage", {
        chat_id: unwrap(target.chat),
        text: "[TEST]\n" + renderText(p.text[bot.language], bot.language, menu.offers.length),
        reply_markup
      });
      check(!r.error, "apiResponse", 502);
      return {};
    }
    if (op === "resume") check(bot.active && bot.verified && s.live, "unavailable");
    if (["publish", "restore", "resume"].includes(op)) {
      const c = menu || s.live;
      if (c.offers.length) requireGrant(req, "commerce.read");
      if (c.sales || s.live?.sales || c.stock) requireGrant(req, "commerce.write");
      if (c.source) {
        requireGrant(req, "webhooks.write");
        check(
          c.stock &&
            (await require("../../models/WebhookEndpoint").exists({
              _id: c.source,
              inboundOwner: req.user._id,
              inboundAction: "notify",
              enabled: true,
              _trash: { $exists: false }
            })),
          "invalid",
          400
        );
      }
      if (c.ai) requireGrant(req, "mcp.write");
      if (c.tickets) requireGrant(req, "support.write");
      if (c.campaigns) requireGrant(req, "telegram.groups.send");
      if (c.wallet) requireGrant(req, "wallets.read");
      const list = await Product.find({
        sku: { $in: c.offers.map(o => o.sku) },
        active: true,
        _trash: { $exists: false }
      }).lean();
      check(
        c.offers.every(o =>
          list.some(p => p.sku === o.sku && (p.kind === "service" || (!o.stars && p.kind === "digital")))
        ),
        "invalid",
        400
      );
    }
    const next = nextStore(s, input, menu);
    const r = await Bot.updateOne(
      { _id: b, owner: bot.owner, revision: bot.revision, "store.version": s.version || { $exists: false } },
      { $set: { store: next } }
    );
    check(r.modifiedCount, "stale");
    if (s.live?.ai && (next.paused || !next.live?.ai)) {
      await require("../zaloBot/inbox").telegram.cancel({ bot: b });
      await require("../../models/TelegramBot").Delivery.updateMany(
        { bot: b, source: { $in: ["mcp", "consent"] }, state: { $in: ["pending_approval", "queued"] } },
        { $set: { state: "cancelled", reason: "revoked", finishedAt: new Date() }, $unset: { body: 1, proof: 1 } }
      );
    }
  }
  await record(bot, op, "ok");
  return {};
}
function router() {
  const r = require("express").Router();
  r.get("/:bot", async (req, res) => res.apiSuccess(await read(req)));
  r.post(
    "/change",
    require("../../middleware/adminAction").requireAction,
    require("../../middleware/recentAuth"),
    require("../../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "tg-shop-admin" }),
    async (req, res) => res.apiSuccess((await write(req)) || {})
  );
  return r;
}
module.exports = { router, nextStore, read, write };
