"use strict";
const mongoose = require("mongoose");
const { hash, wrap, unwrap, id, day, validation } = require("../zaloBot/common");
const { Payment, Intent } = require("../../models/TelegramStore");
const Product = require("../../models/CommerceProduct");
const Order = require("../../models/CommerceOrder");
const Grant = require("../../models/CommerceEntitlement");
const { Bot, Target } = require("../../models/TelegramBot");
const { customer, allowed, call, record } = require("./access");
const { can } = require("../adminPermissions");
const { check } = validation("telegram");
const current = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });
function eligible(store, product) {
  return (
    (!store?.paused &&
      store?.live?.sales &&
      product?.active &&
      product.kind === "service" &&
      store.live.offers.find(o => o.sku === product.sku)?.stars) ||
    0
  );
}
function match(intent, packet, chat, bot) {
  return (
    !!intent &&
    intent.bot === bot._id &&
    intent._id === packet.invoice_payload &&
    packet.currency === "XTR" &&
    packet.total_amount === intent.price &&
    intent.senderKey === hash(bot._id, String(chat))
  );
}
function available(p, now = Date.now()) {
  if (p.stockUntil && p.stockUntil <= now) return 0;
  return p.availableUnits == null ? Infinity : p.availableUnits - (p.holds || []).filter(h => h.until > now).length;
}
async function invoice(bot, chat, target, p, amount, code) {
  check(target && amount && eligible(bot.store, p) === amount);
  const intent = {
    _id: code,
    bot: bot._id,
    product: p._id,
    price: amount,
    productRevision: p.revision,
    release: bot.store.release,
    user: target.owner,
    target: target._id,
    senderKey: target.senderKey,
    state: "issued",
    expires: new Date(Date.now() + 10 * 60000),
    terms: hash(bot.store.live.terms)
  };
  await Intent.create(intent);
  const r = await call(bot, "sendInvoice", {
    chat_id: chat,
    title: p.name.slice(0, 30),
    description: (p.description || p.name).slice(0, 250),
    payload: code,
    provider_token: "",
    currency: "XTR",
    prices: [{ label: p.sku, amount }],
    start_parameter: "shop"
  });
  await record(bot, "invoice", r.error || "accepted", code);
  return !r.error;
}
async function reserve(bot, q) {
  if (
    !bot.active ||
    !bot.verified ||
    !q.from?.id ||
    q.from.is_bot !== false ||
    typeof q.invoice_payload !== "string" ||
    !(await allowed(bot))
  )
    return false;
  const owner = await require("./access").user(bot.owner);
  if (!owner || !can(owner, "commerce.write")) return false;
  return mongoose.connection.transaction(
    async session => {
      const a = await Intent.findOne({ _id: q.invoice_payload, bot: bot._id, expires: { $gt: new Date() } })
        .session(session)
        .lean();
      if (!match(a, q, q.from.id, bot) || a.release !== bot.store?.release) return false;
      const { target } = await customer(bot, q.from.id, session);
      if (target?._id !== a.target) return false;
      if (a.state === "reserved")
        return (
          a.holdUntil > Date.now() &&
          a.query === hash(q.id) &&
          eligible(bot.store, await Product.findById(a.product).session(session).lean()) === a.price
        );
      if (
        a.state !== "issued" ||
        !(await Bot.exists({
          _id: bot._id,
          "store.release": a.release,
          "store.paused": false,
          active: true,
          verified: true
        }).session(session))
      )
        return false;
      if (
        await Intent.exists({
          user: a.user,
          product: a.product,
          state: "reserved",
          holdUntil: { $gt: new Date() }
        }).session(session)
      )
        return false;
      const p = await Product.findOne({ _id: a.product, revision: a.productRevision, _trash: { $exists: false } })
        .session(session)
        .lean();
      if (eligible(bot.store, p) !== a.price || available(p) < 1) return false;
      if (await Grant.exists({ user: a.user, product: a.product, status: "active", ...current() }).session(session))
        return false;
      const until = new Date(Date.now() + 120000);
      await Target.updateOne(
        { _id: a.target, revision: target.revision },
        { $set: { storeCheckout: a._id } },
        { session }
      );
      if (p.availableUnits != null) {
        const holds = (p.holds || []).filter(h => h.until > Date.now());
        holds.push({ _id: a._id, until });
        await Product.updateOne({ _id: p._id }, { $set: { holds }, $inc: { stockRevision: 1 } }, { session });
      }
      await Intent.updateOne(
        { _id: a._id },
        { $set: { state: "reserved", holdUntil: until, query: hash(q.id), expires: new Date(Date.now() + day) } },
        { session }
      );
      return true;
    },
    { maxCommitTimeMS: 1200 }
  );
}
async function fulfill(bot, key) {
  return mongoose.connection.transaction(async session => {
    const row = await Payment.findOne({ _id: key, bot: bot._id, state: "paid_pending_fulfillment" })
      .session(session)
      .lean();
    if (!row) return;
    const a = await Intent.findOne({ _id: row.intent, bot: bot._id, state: "reserved" }).session(session).lean();
    const chat = unwrap(row.sender);
    const { target } = await customer(bot, chat, session);
    const p =
      a &&
      (await Product.findOne({
        _id: a.product,
        active: true,
        kind: "service",
        revision: a.productRevision,
        _trash: { $exists: false }
      })
        .select("+delivery")
        .session(session)
        .lean());
    if (
      !a ||
      a.holdUntil <= Date.now() ||
      !p ||
      target?._id !== a.target ||
      String(target.owner) !== String(a.user) ||
      !match(a, unwrap(row.evidence), chat, bot) ||
      (await Grant.exists({ user: a.user, product: p._id, status: "active", ...current() }).session(session)) ||
      (p.availableUnits != null && (!p.availableUnits || !p.holds?.some(h => h._id === a._id && h.until > Date.now())))
    ) {
      await Payment.updateOne({ _id: key }, { $set: { state: "review" } }, { session });
      return;
    }
    await Product.updateOne(
      { _id: p._id },
      {
        $inc: { sales: 1, ...(p.availableUnits != null && { availableUnits: -1, stockRevision: 1 }) },
        $pull: { holds: { _id: a._id } }
      },
      { session }
    );
    const order = new mongoose.Types.ObjectId();
    const item = {
      productId: String(p._id),
      sku: p.sku,
      name: p.name,
      kind: p.kind,
      addon: "",
      price: a.price,
      quantity: 1,
      subtotal: a.price,
      delivery: p.delivery,
      days: p.days,
      expiresAt: p.days ? new Date(Date.now() + day * p.days) : null
    };
    const reference = "XTR" + String(order).toUpperCase();
    await Order.create(
      [
        {
          _id: order,
          user: a.user,
          reference,
          total: a.price,
          currency: "XTR",
          paymentSource: "telegram_stars",
          starPaymentRef: key,
          status: "fulfilled",
          items: [item],
          idempotencyKey: "xtr-" + key,
          fingerprint: hash(a._id, key)
        }
      ],
      { session }
    );
    await Grant.create(
      [{ user: a.user, order, product: p._id, sku: p.sku, kind: p.kind, units: 1, expiresAt: item.expiresAt }],
      { session }
    );
    await Intent.updateOne({ _id: a._id }, { $set: { state: "fulfilled" } }, { session });
    await Payment.updateOne(
      { _id: key },
      { $set: { state: "fulfilled", order, user: a.user, product: p._id, target: a.target } },
      { session }
    );
    return reference;
  });
}
async function reversed(bot, key) {
  await mongoose.connection.transaction(async session => {
    const row = await Payment.findOne({ _id: key, bot: bot._id }).session(session).lean();
    if (!row || row.state === "refunded") return;
    if (row.order) {
      await Order.updateOne(
        { _id: row.order, starPaymentRef: key, currency: "XTR" },
        { $set: { status: "refunded", refundedAt: new Date(), refundReason: row.reason || "Telegram Stars" } },
        { session }
      );
      await Grant.updateMany({ order: row.order, user: row.user }, { $set: { status: "revoked" } }, { session });
    }
    await Payment.updateOne({ _id: key }, { $set: { state: "refunded", refundedAt: new Date() } }, { session });
  });
}
async function receive(bot, body) {
  const q = body.pre_checkout_query;
  if (q) {
    let ok = false;
    try {
      ok = await Promise.race([
        reserve(bot, q),
        new Promise(resolve => {
          const t = setTimeout(() => resolve(false), 3500);
          t.unref();
        })
      ]);
    } catch {
      ok = false;
    }
    const result = await call(bot, "answerPreCheckoutQuery", {
      pre_checkout_query_id: q.id,
      ok,
      ...(!ok && { error_message: "Đơn không còn hợp lệ / Order unavailable" })
    });
    return record(bot, "checkout", result.error || (ok ? "approved" : "rejected"));
  }
  const m = body.message;
  const pay = m.successful_payment || m.refunded_payment;
  if (
    m.forward_origin ||
    m.forward_date ||
    m.chat?.type !== "private" ||
    !pay.telegram_payment_charge_id ||
    pay.currency !== "XTR" ||
    !Number.isSafeInteger(m.chat.id) ||
    !Number.isSafeInteger(pay.total_amount)
  )
    return;
  const key = hash(bot._id, pay.telegram_payment_charge_id);
  const refund = !!m.refunded_payment;
  const valid = m.from?.is_bot === false && m.from.id === m.chat.id && bot.active && bot.verified;
  const doc = {
    bot: bot._id,
    intent: pay.invoice_payload,
    amount: pay.total_amount,
    charge: wrap(pay.telegram_payment_charge_id),
    sender: wrap(m.chat.id),
    evidence: wrap({ invoice_payload: pay.invoice_payload, total_amount: pay.total_amount, currency: pay.currency }),
    state: refund ? "refunded" : valid ? "paid_pending_fulfillment" : "review"
  };
  await Payment.updateOne({ _id: key }, { $setOnInsert: doc }, { upsert: true });
  if (refund) return reversed(bot, key);
  const ref = await fulfill(bot, key);
  if (ref)
    await call(bot, "sendMessage", {
      chat_id: m.chat.id,
      text: "✓ " + ref + " · " + pay.total_amount + " XTR\n/paysupport"
    });
  await record(bot, "payment", ref ? "fulfilled" : "recorded", key);
}
async function refund(bot, key, reason) {
  check(reason);
  const row = await Payment.findOneAndUpdate(
    { _id: key, bot: bot._id, state: { $in: ["fulfilled", "review"] } },
    { $set: { state: "refund_pending", reason } }
  ).lean();
  check(row);
  const response = await call(bot, "refundStarPayment", {
    user_id: unwrap(row.sender),
    telegram_payment_charge_id: unwrap(row.charge)
  });
  if (response.result === true) return reversed(bot, key);
  if (["400", "403", "429", "revoked", "network"].includes(response.error))
    await Payment.updateOne({ _id: key, state: "refund_pending" }, { $set: { state: row.state } });
  check(false, "apiResponse", 502);
}
async function reconcile(bot, offset = 0) {
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 2147483547, "invalid", 400);
  const result = await call(bot, "getStarTransactions", { limit: 100, offset });
  check(Array.isArray(result.result?.transactions), "apiResponse", 502);
  let unmatched = 0;
  for (const tx of result.result.transactions) {
    const key = hash(bot._id, tx.id);
    const row = await Payment.findOne({ _id: key, bot: bot._id }).lean();
    const partner = tx.source || tx.receiver;
    if (partner?.type !== "user") continue;
    if (!row || row.amount !== Math.abs(tx.amount) || partner.user?.id !== unwrap(row.sender)) {
      unmatched++;
      continue;
    }
    if (tx.receiver && tx.amount < 0) await reversed(bot, key);
    else if (tx.source && row.state === "paid_pending_fulfillment") await fulfill(bot, key);
  }
  await record(bot, "reconcile", unmatched ? "review" : "ok", String(unmatched));
  return {
    unmatched,
    offset,
    count: result.result.transactions.length,
    next: result.result.transactions.length === 100 ? offset + 100 : null
  };
}
module.exports = { eligible, match, available, invoice, receive, refund, reconcile, fulfill, reversed };
