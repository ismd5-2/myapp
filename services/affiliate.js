const mongoose = require("mongoose"),
  crypto = require("crypto");
const Account = require("../models/AffiliateAccount"),
  Click = require("../models/AffiliateClick"),
  Referral = require("../models/AffiliateReferral"),
  Policy = require("../models/AffiliatePolicy"),
  Commission = require("../models/AffiliateCommission"),
  User = require("../models/User"),
  Order = require("../models/CommerceOrder"),
  Product = require("../models/CommerceProduct"),
  Wallet = require("../models/Wallet"),
  Transaction = require("../models/WalletTransaction"),
  Audit = require("../models/AuditLog"),
  Notification = require("../models/Notification");
const wallet = require("./wallet"),
  permissions = require("./adminPermissions"),
  realtime = require("./realtime"),
  preferences = require("./notificationPreferences"),
  notifications = require("./notification"),
  AppError = require("./appError"),
  logger = require("./logger");
const models = [Account, Click, Referral, Policy, Commission, Wallet, Transaction, Audit, Notification];
const hash = v => crypto.createHash("sha256").update(v).digest("hex");
const id = v => {
  if (typeof v !== "string" || !/^[a-f0-9]{24}$/i.test(v)) throw new AppError(400, "errors.validation");
  return v.toLowerCase();
};
const defaults = { enabled: false, windowDays: 30, revision: 0 };
async function prepare() {
  await Promise.all(models.map(m => m.init()));
}
async function atomic(work) {
  await prepare();
  const h = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!h.setName && h.msg !== "isdbgrid") throw new AppError(503, "wallet.transactions_unavailable");
  for (let n = 0; n < 4; n++) {
    const session = await mongoose.startSession();
    try {
      let result;
      await require("./backgroundWrites").transaction(
        session,
        async () => {
          result = await work(session);
        },
        { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" }, maxCommitTimeMS: 10000 }
      );
      return result;
    } catch (e) {
      if (e.code === 11000 && n < 3) continue;
      throw e;
    } finally {
      await session.endSession();
    }
  }
}
function policyInput(x, global = false) {
  if (!x || !Number.isSafeInteger(x.revision) || x.revision < 0) throw new AppError(400, "errors.validation");
  if (global) {
    if (typeof x.enabled !== "boolean" || !Number.isSafeInteger(x.windowDays) || x.windowDays < 1 || x.windowDays > 365)
      throw new AppError(400, "errors.validation");
    return { enabled: x.enabled, windowDays: x.windowDays };
  }
  if (
    !["off", "percent", "fixed"].includes(x.mode) ||
    !Number.isSafeInteger(x.value) ||
    x.value < 0 ||
    x.value > wallet.MAX_BALANCE ||
    (x.mode === "percent" && x.value > 10000) ||
    (x.mode === "off" && x.value !== 0) ||
    (x.mode !== "off" && x.value < 1)
  )
    throw new AppError(400, "affiliate.invalid_policy");
  return { mode: x.mode, value: x.value };
}
function amount(line, policy) {
  if (!policy || policy.mode === "off") return 0;
  const raw =
    policy.mode === "percent"
      ? (BigInt(line.subtotal) * BigInt(policy.value)) / 10000n
      : BigInt(policy.value) * BigInt(line.quantity);
  return Number(raw > BigInt(line.subtotal) ? BigInt(line.subtotal) : raw);
}
function view(c, admin = false) {
  return {
    id: String(c._id),
    reference: c.reference,
    amount: c.amount,
    status: c.status,
    policy: c.policy.map(p => ({ sku: p.sku, mode: p.mode, value: p.value, amount: p.amount })),
    reason: c.reason,
    createdAt: c.createdAt,
    approvedAt: c.approvedAt,
    paidAt: c.paidAt,
    paidAmount: c.paidAmount,
    offset: c.offset,
    recovered: c.recovered,
    debtAdded: c.debtAdded,
    ...(admin ? { buyerId: String(c.buyer), referrerId: String(c.referrer), orderId: String(c.order) } : {})
  };
}
async function audit(req, action, target, metadata, session) {
  await Audit.create(
    [
      {
        actor: req.user._id,
        action: "affiliate." + action,
        resource: "affiliate",
        target: String(target),
        requestId: String(req.id || "").slice(0, 160),
        metadata
      }
    ],
    { session }
  );
}
async function notice(userId, c, key, session) {
  const user = await User.findById(userId)
    .select("settings.notification settings.notificationPreferences")
    .session(session)
    .lean();
  if (!user) return null;
  return (
    await Notification.create(
      [
        {
          user: userId,
          category: "account",
          source: "system",
          visible: preferences.effective(user).account.inApp,
          titleKey: "affiliate.title",
          messageKey: "affiliate.notice_" + key,
          params: { reference: c.reference, amount: c.amount },
          data: { url: "/affiliate", commissionId: String(c._id) },
          dedupeKey: "affiliate:" + c._id + ":" + key
        }
      ],
      { session }
    )
  )[0];
}
function changed(userId) {
  try {
    if (userId) realtime.emitLocalUser(userId, "affiliate:changed", {});
    realtime.emitLocalPermission("affiliate.read", "admin:affiliate-changed", {});
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "affiliate" });
  } catch (e) {
    logger.warn("affiliate.realtime_failed", { error: e.message });
  }
}
async function publish(c, req, posted = null, n = null) {
  changed(c.referrer);
  if (posted)
    await wallet.publish({ user: c.referrer, sequence: posted.result.transaction.sequence }, posted.notice, req);
  if (n?.visible)
    try {
      realtime.emitLocalUser(c.referrer, "notification:new", notifications.serialize(n, req.lang || "vi"));
    } catch (e) {
      logger.warn("affiliate.notice_failed", { error: e.message });
    }
}
async function settings() {
  return (await Policy.findById("global").lean()) || defaults;
}
async function savePolicy(req, key, input) {
  if (!permissions.can(req.user, "affiliate.write")) throw new AppError(403, "errors.forbidden");
  const global = key === "global",
    values = policyInput(input, global);
  if (!global) key = id(key);
  const result = await atomic(async session => {
    if (!global) {
      const fenced = await Product.updateOne(
        { _id: key, _trash: { $exists: false } },
        { $inc: { revision: 1 } },
        { session }
      );
      if (!fenced.matchedCount) throw new AppError(404, "errors.not_found");
    }
    const old = await Policy.findById(key).session(session).lean();
    if ((old?.revision || 0) !== input.revision) throw new AppError(409, "affiliate.stale");
    const p = await Policy.findOneAndUpdate(
      { _id: key },
      { $set: values, $inc: { revision: 1 } },
      { upsert: true, returnDocument: "after", session, runValidators: true }
    ).lean();
    await audit(req, "policy_saved", key, values, session);
    return p;
  });
  changed(null);
  if (global)
    try {
      realtime.emitLocalRoles(["user", "moderator", "admin"], "affiliate:changed", {});
    } catch (e) {
      logger.warn("affiliate.realtime_failed", { error: e.message });
    }
  return result;
}
async function adminPolicies(query = {}) {
  const filter = {
    _trash: { $exists: false },
    ...(query.before === undefined ? {} : { _id: { $lt: id(query.before) } })
  };
  const rows = await Product.find(filter).select("sku name price").sort({ _id: -1 }).limit(21).lean();
  const products = rows.slice(0, 20);
  return {
    settings: await settings(),
    products,
    policies: await Policy.find({ _id: { $in: products.map(p => String(p._id)) } }).lean(),
    nextProducts: rows.length > 20 ? String(rows[19]._id) : null
  };
}
async function account(userId, session = null) {
  return Account.findOneAndUpdate(
    { user: userId },
    { $setOnInsert: { code: crypto.randomBytes(12).toString("hex") } },
    { upsert: true, returnDocument: "after", session, runValidators: true }
  ).lean();
}
async function summary(req) {
  const a = await account(req.user._id);
  const refs = await Referral.countDocuments({ referrer: req.user._id });
  const totals = await Commission.aggregate([
    { $match: { referrer: req.user._id } },
    { $group: { _id: "$status", amount: { $sum: "$amount" }, orders: { $sum: 1 } } }
  ]);
  return {
    code: a.code,
    path: "/r/" + a.code,
    clicks: a.clicks,
    users: refs,
    debt: a.debt,
    totals,
    settings: await settings()
  };
}
async function click(req, res, code) {
  res.set("Cache-Control", "no-store");
  if (!/^[a-f0-9]{24}$/.test(code)) throw new AppError(404, "errors.not_found");
  const conf = await settings(),
    a = await Account.findOne({ code }).lean();
  if (!conf.enabled || !a) return res.redirect("/auth/register");
  const u = await User.findById(a.user).select("active status").lean();
  if (!u || u.active === false || u.status === "disabled" || String(req.user?._id || "") === String(a.user))
    return res.redirect("/auth/register");
  const token = crypto.randomBytes(32).toString("hex"),
    expiresAt = new Date(Date.now() + conf.windowDays * 86400000);
  await atomic(async session => {
    const global = await Policy.findById("global").session(session).lean();
    if (!global?.enabled || global.revision !== conf.revision) throw new AppError(409, "affiliate.stale");
    await Policy.updateOne({ _id: "global" }, { $inc: { fence: 1 } }, { session });
    await Click.create([{ tokenHash: hash(token), referrer: a.user, expiresAt }], { session });
    await Account.updateOne({ _id: a._id }, { $inc: { clicks: 1, revision: 1 } }, { session });
  });
  res.cookie("affiliate_ref", token, {
    httpOnly: true,
    secure: req.secure || process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: conf.windowDays * 86400000
  });
  changed(a.user);
  return res.redirect("/auth/register");
}
// One attribution decision at first login, common to password/social/passkey flows.
// A click must precede account creation; existing accounts cannot be retrofitted.
async function attach(userId, req) {
  const token = req.cookies?.affiliate_ref;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return;
  const referrer = await atomic(async session => {
    if (await Referral.exists({ buyer: userId }).session(session)) return;
    const user = await User.findById(userId).select("createdAt").session(session).lean();
    if (!user) return;
    let c = null;
    if (typeof token === "string" && /^[a-f0-9]{64}$/.test(token)) {
      c = await Click.findOne({
        tokenHash: hash(token),
        consumedUser: null,
        expiresAt: { $gt: new Date() },
        createdAt: { $lte: user.createdAt }
      })
        .session(session)
        .lean();
      if (c && String(c.referrer) === String(userId)) c = null;
    }
    // Previously logged-in legacy users also get a permanent empty attribution.
    if (c && (await require("../models/AuthSession").exists({ user: userId }).session(session))) c = null;
    if (c) await Click.updateOne({ _id: c._id, consumedUser: null }, { $set: { consumedUser: userId } }, { session });
    await Referral.create(
      [{ buyer: userId, referrer: c?.referrer || null, click: c?._id || null, expiresAt: c?.expiresAt || null }],
      { session }
    );
    return c?.referrer || null;
  });
  if (referrer) changed(referrer);
}
async function onCheckout(req, order, session) {
  const conf = await Policy.findById("global").session(session).lean();
  if (!conf?.enabled) return null;
  const ref = await Referral.findOne({ buyer: order.user, referrer: { $ne: null }, expiresAt: { $gt: new Date() } })
    .session(session)
    .lean();
  if (!ref || String(ref.referrer) === String(order.user)) return null;
  const user = await User.findById(ref.referrer).select("active status").session(session).lean();
  if (!user || user.active === false || user.status === "disabled") return null;
  await Policy.updateOne({ _id: "global" }, { $inc: { fence: 1 } }, { session });
  const lines = [];
  for (const item of order.items) {
    const p = await Policy.findById(item.productId).session(session).lean();
    const value = amount(item, p);
    if (!value) continue;
    await Policy.updateOne({ _id: p._id }, { $inc: { fence: 1 } }, { session });
    lines.push({
      productId: item.productId,
      sku: item.sku,
      mode: p.mode,
      value: p.value,
      revision: p.revision,
      quantity: item.quantity,
      subtotal: item.subtotal,
      amount: value
    });
  }
  const total = lines.reduce((s, p) => s + p.amount, 0);
  if (!total) return null;
  const c = (
    await Commission.create(
      [
        {
          referrer: ref.referrer,
          buyer: order.user,
          order: order._id,
          reference: order.reference,
          amount: total,
          policy: lines
        }
      ],
      { session }
    )
  )[0].toObject();
  await audit(req, "created", c._id, { orderId: String(order._id), amount: total }, session);
  const n = await notice(c.referrer, c, "pending", session);
  return { c, n };
}
function posting(req, c, type, value, source) {
  const v = wallet.validate(String(c.referrer), String(req.user._id), {
    type,
    amount: value,
    reason: c.reference,
    idempotencyKey: source + "_" + c._id
  });
  v.source = source;
  v.sourceId = c._id;
  v.fingerprint = hash(v.fingerprint + source + String(c._id));
  return v;
}
async function list(req, query = {}, admin = false) {
  const filter = admin ? {} : { referrer: req.user._id };
  if (query.before !== undefined) filter._id = { $lt: id(query.before) };
  if (query.status !== undefined) {
    if (!["pending", "available", "paid", "canceled"].includes(query.status))
      throw new AppError(400, "errors.validation");
    filter.status = query.status;
  }
  const rows = await Commission.find(filter).sort({ _id: -1 }).limit(21).lean();
  return { items: rows.slice(0, 20).map(c => view(c, admin)), next: rows.length > 20 ? String(rows[19]._id) : null };
}
async function decide(req, commissionId, input) {
  if (!permissions.can(req.user, "affiliate.write")) throw new AppError(403, "errors.forbidden");
  id(commissionId);
  if (
    !["approve", "cancel"].includes(input?.decision) ||
    typeof input.reason !== "string" ||
    !input.reason.trim() ||
    input.reason.trim().length > 500
  )
    throw new AppError(400, "affiliate.reason_required");
  const r = await atomic(async session => {
    const c = await Commission.findById(commissionId).session(session).lean();
    if (!c) throw new AppError(404, "errors.not_found");
    const next = input.decision === "approve" ? "available" : "canceled";
    if (c.status === next) return { c, replayed: true };
    if (c.status !== "pending") throw new AppError(409, "affiliate.stale");
    const o = await Order.findById(c.order).session(session).lean();
    if (!o || o.status !== "fulfilled") throw new AppError(409, "affiliate.stale");
    await Order.updateOne({ _id: o._id, status: "fulfilled" }, { $inc: { affiliateRevision: 1 } }, { session });
    c.status = next;
    c.reason = input.reason.trim();
    c.approvedBy = req.user._id;
    c.approvedAt = new Date();
    await Commission.updateOne(
      { _id: c._id, status: "pending" },
      { $set: { status: c.status, reason: c.reason, approvedBy: c.approvedBy, approvedAt: c.approvedAt } },
      { session }
    );
    await audit(req, "decision", c._id, { decision: input.decision, reason: c.reason }, session);
    const n = await notice(c.referrer, c, next, session);
    return { c, n, replayed: false };
  });
  if (!r.replayed) await publish(r.c, req, null, r.n);
  return { commission: view(r.c, true), replayed: r.replayed };
}
async function transfer(req, commissionId) {
  id(commissionId);
  const r = await atomic(async session => {
    const c = await Commission.findOne({ _id: commissionId, referrer: req.user._id }).session(session).lean();
    if (!c) throw new AppError(404, "errors.not_found");
    if (c.status === "paid") return { c, replayed: true };
    if (c.status !== "available") throw new AppError(409, "affiliate.stale");
    const o = await Order.findById(c.order).session(session).lean();
    if (!o || o.status !== "fulfilled") throw new AppError(409, "affiliate.stale");
    await Order.updateOne({ _id: o._id, status: "fulfilled" }, { $inc: { affiliateRevision: 1 } }, { session });
    const a = await account(c.referrer, session),
      offset = Math.min(a.debt, c.amount),
      net = c.amount - offset;
    const posted = net
      ? await wallet.postInSession(req, posting(req, c, "credit", net, "affiliate_payment"), session)
      : null;
    await Account.updateOne({ _id: a._id }, { $inc: { debt: -offset, revision: 1 } }, { session });
    c.status = "paid";
    c.paidAt = new Date();
    c.paidAmount = net;
    c.offset = offset;
    c.payment = posted?.result.transaction.id || null;
    await Commission.updateOne(
      { _id: c._id, status: "available" },
      { $set: { status: c.status, paidAt: c.paidAt, paidAmount: net, offset, payment: c.payment } },
      { session }
    );
    await audit(req, "transfer", c._id, { amount: c.amount, net, offset }, session);
    const n = await notice(c.referrer, c, "paid", session);
    return { c, posted, n, replayed: false };
  });
  if (!r.replayed) await publish(r.c, req, r.posted, r.n);
  return { commission: view(r.c), replayed: r.replayed };
}
async function onRefund(req, order, session) {
  const c = await Commission.findOne({ order: order._id }).session(session).lean();
  if (!c || c.status === "canceled") return null;
  let posted = null;
  if (c.status === "paid") {
    const a = await account(c.referrer, session),
      w = await Wallet.findOne({ user: c.referrer }).session(session).lean();
    const exists = await User.exists({ _id: c.referrer }).session(session);
    const recovered = exists ? Math.min(w?.balance || 0, c.paidAmount) : 0,
      debtAdded = c.offset + c.paidAmount - recovered;
    if (recovered)
      posted = await wallet.postInSession(req, posting(req, c, "debit", recovered, "affiliate_reversal"), session);
    if (!Number.isSafeInteger(a.debt + debtAdded) || a.debt + debtAdded > Number.MAX_SAFE_INTEGER)
      throw new AppError(409, "wallet.balance_limit");
    await Account.updateOne({ _id: a._id }, { $inc: { debt: debtAdded, revision: 1 } }, { session });
    c.recovered = recovered;
    c.debtAdded = debtAdded;
    c.reversal = posted?.result.transaction.id || null;
  }
  c.status = "canceled";
  c.reason = order.refundReason;
  await Commission.updateOne(
    { _id: c._id },
    {
      $set: { status: c.status, reason: c.reason, recovered: c.recovered, debtAdded: c.debtAdded, reversal: c.reversal }
    },
    { session }
  );
  await audit(req, "refund", c._id, { amount: c.amount, recovered: c.recovered, debtAdded: c.debtAdded }, session);
  const n = await notice(c.referrer, c, "canceled", session);
  return { c, posted, n };
}
module.exports = {
  prepare,
  policyInput,
  amount,
  settings,
  savePolicy,
  adminPolicies,
  summary,
  click,
  attach,
  onCheckout,
  onRefund,
  decide,
  transfer,
  list,
  publish,
  changed
};
