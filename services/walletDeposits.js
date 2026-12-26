const mongoose = require("mongoose");
const crypto = require("crypto");
const Deposit = require("../models/WalletDeposit");
const Transaction = require("../models/WalletTransaction");
const Wallet = require("../models/Wallet");
const Audit = require("../models/AuditLog");
const Notification = require("../models/Notification");
const Config = require("../models/Config");
const User = require("../models/User");
const wallet = require("./wallet");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const preferences = require("./notificationPreferences");
const realtime = require("./realtime");
const logger = require("./logger");
const defaults = { enabled: false, minimum: 10000, maximum: 100000000, hours: 24, instructions: "" };
const settingKey = "wallet_deposit_settings";
const id = value => {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError(400, "errors.validation");
  return value;
};
function validateSettings(input) {
  if (
    !input ||
    typeof input.enabled !== "boolean" ||
    !Number.isSafeInteger(input.minimum) ||
    input.minimum < 1 ||
    !Number.isSafeInteger(input.maximum) ||
    input.maximum < input.minimum ||
    input.maximum > wallet.MAX_BALANCE ||
    !Number.isSafeInteger(input.hours) ||
    input.hours < 1 ||
    input.hours > 168 ||
    typeof input.instructions !== "string" ||
    input.instructions.trim().length > 4000 ||
    (input.enabled && !input.instructions.trim())
  )
    throw new AppError(400, "deposits.invalid_settings");
  return {
    enabled: input.enabled,
    minimum: input.minimum,
    maximum: input.maximum,
    hours: input.hours,
    instructions: input.instructions.trim()
  };
}
async function settings() {
  const config = await Config.findOne({ key: settingKey }).lean();
  return validateSettings(config?.value || defaults);
}
async function prepare() {
  await Promise.all([
    Deposit.init(),
    Transaction.init(),
    Wallet.init(),
    Audit.init(),
    Notification.init(),
    Config.init()
  ]);
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") throw new AppError(503, "wallet.transactions_unavailable");
}
function serialize(d, admin = false) {
  const status = d.status === "pending" && new Date(d.expiresAt).getTime() <= Date.now() ? "expired" : d.status;
  return {
    id: String(d._id),
    amount: d.amount,
    reference: d.reference,
    note: d.note,
    instructions: d.instructions,
    status,
    expiresAt: d.expiresAt,
    createdAt: d.createdAt,
    reviewedAt: d.reviewedAt,
    reviewReason: d.reviewReason,
    transactionId: d.transaction ? String(d.transaction) : null,
    ...(admin
      ? {
          userId: String(d.user?._id || d.user),
          userName: d.user?.name || "",
          userEmail: d.user?.email || "",
          reviewerId: d.reviewer ? String(d.reviewer) : null
        }
      : {})
  };
}
function changed(d) {
  try {
    const event = { id: String(d._id), userId: String(d.user) };
    realtime.emitLocalUser(d.user, "deposit:changed", event);
    realtime.emitLocalPermission("deposits.read", "admin:deposit-changed", event);
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "deposit" });
    // Inbox fetch localizes on the recipient's request.
    realtime.emitLocalUser(d.user, "notification:new", {});
  } catch (error) {
    logger.warn("deposit.realtime_failed", { error: error.message });
  }
}
async function notice(d, key, session) {
  const user = await User.findById(d.user)
    .select("settings.notification settings.notificationPreferences")
    .session(session)
    .lean();
  if (!user) throw new AppError(404, "errors.user_not_found");
  await Notification.create(
    [
      {
        user: d.user,
        category: "account",
        source: "system",
        visible: preferences.effective(user).account.inApp,
        titleKey: "deposits.title",
        messageKey: "deposits.notice_" + key,
        params: { reference: d.reference, amount: d.amount },
        data: { url: "/wallet/deposits", depositId: String(d._id) },
        dedupeKey: "deposit:" + d._id + ":" + key
      }
    ],
    { session }
  );
}
async function audit(req, d, action, session, extra = {}) {
  await Audit.create(
    [
      {
        actor: req.user._id,
        action: "deposit." + action,
        resource: "deposit",
        target: String(d._id),
        requestId: String(req.id || "").slice(0, 160),
        metadata: { userId: String(d.user), amount: d.amount, reference: d.reference, ...extra }
      }
    ],
    { session }
  );
}
async function saveSettings(req, input) {
  if (!permissions.can(req.user, "deposits.write")) throw new AppError(403, "errors.forbidden");
  const value = validateSettings(input);
  await prepare();
  const session = await mongoose.startSession();
  try {
    await require("./backgroundWrites").transaction(session, async () => {
      await Config.findOneAndUpdate(
        { key: settingKey },
        { $set: { value, type: "object", public: false } },
        { upsert: true, session, runValidators: true }
      );
      await Audit.create(
        [{ actor: req.user._id, action: "deposit.settings", resource: "deposit", target: settingKey, after: value }],
        { session }
      );
    });
  } finally {
    await session.endSession();
  }
  await require("./config").refresh();
  try {
    realtime.emitLocalPermission("deposits.read", "admin:deposit-changed", {});
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "deposit" });
  } catch (error) {
    logger.warn("deposit.realtime_failed", { error: error.message });
  }
  return value;
}
function validateRequest(input) {
  const note = input?.note === undefined ? "" : input.note;
  if (
    !input ||
    !Number.isSafeInteger(input.amount) ||
    input.amount < 1 ||
    input.amount > wallet.MAX_BALANCE ||
    typeof note !== "string" ||
    note.trim().length > 500 ||
    typeof input.idempotencyKey !== "string" ||
    !/^[a-zA-Z0-9_-]{16,100}$/.test(input.idempotencyKey)
  )
    throw new AppError(400, "deposits.invalid_request");
  return {
    amount: input.amount,
    note: note.trim(),
    idempotencyKey: input.idempotencyKey,
    fingerprint: crypto
      .createHash("sha256")
      .update(JSON.stringify([input.amount, note.trim()]))
      .digest("hex")
  };
}
function replay(d, values) {
  if (d.fingerprint !== values.fingerprint) throw new AppError(409, "wallet.request_conflict");
  return { deposit: serialize(d), replayed: true };
}
async function create(req, input) {
  const values = validateRequest(input),
    identity = { user: req.user._id, idempotencyKey: values.idempotencyKey };
  await prepare();
  const session = await mongoose.startSession();
  let result, document;
  try {
    await require("./backgroundWrites").transaction(
      session,
      async () => {
        const old = await Deposit.findOne(identity).select("+fingerprint").session(session).lean();
        if (old) {
          result = replay(old, values);
          return;
        }
        const config = await Config.findOne({ key: settingKey }).session(session).lean();
        const current = validateSettings(config?.value || defaults);
        if (!current.enabled) throw new AppError(409, "deposits.disabled");
        if (values.amount < current.minimum || values.amount > current.maximum)
          throw new AppError(400, "deposits.outside_limits");
        const _id = new mongoose.Types.ObjectId();
        document = (
          await Deposit.create(
            [
              {
                ...identity,
                ...values,
                _id,
                reference: "NAP" + String(_id).toUpperCase(),
                instructions: current.instructions,
                expiresAt: new Date(Date.now() + current.hours * 3600000)
              }
            ],
            { session }
          )
        )[0];
        await audit(req, document, "created", session);
        await notice(document, "created", session);
        result = { deposit: serialize(document), replayed: false };
      },
      { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" }, maxCommitTimeMS: 10000 }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const old = await Deposit.findOne(identity).select("+fingerprint").lean();
    if (!old) throw error;
    result = replay(old, values);
  } finally {
    await session.endSession();
  }
  if (!result.replayed) changed(document);
  return result;
}
async function list(userId, query = {}, admin = false) {
  const filter = admin ? {} : { user: userId };
  if (query.before !== undefined) filter._id = { $lt: id(query.before) };
  if (query.status !== undefined && query.status !== "all") {
    if (!["pending", "approved", "rejected", "expired"].includes(query.status))
      throw new AppError(400, "errors.validation");
    filter.status = query.status === "expired" ? "pending" : query.status;
    if (query.status === "expired" || query.status === "pending")
      filter.expiresAt = { [query.status === "expired" ? "$lte" : "$gt"]: new Date() };
  }
  let q = Deposit.find(filter).sort({ _id: -1 }).limit(21);
  if (admin) q = q.populate("user", "name email");
  const rows = await q.lean(),
    items = rows.slice(0, 20);
  return { items: items.map(d => serialize(d, admin)), next: rows.length > 20 ? String(items.at(-1)._id) : null };
}
async function review(req, depositId, input, attempt = 0) {
  if (!permissions.can(req.user, "deposits.write")) throw new AppError(403, "errors.forbidden");
  id(depositId);
  if (
    !input ||
    !["approved", "rejected"].includes(input.status) ||
    typeof input.reason !== "string" ||
    !input.reason.trim() ||
    input.reason.trim().length > 500 ||
    (input.status === "approved" && input.paymentVerified !== true)
  )
    throw new AppError(400, "deposits.review_required");
  await prepare();
  const session = await mongoose.startSession();
  let result, document, posted;
  try {
    await require("./backgroundWrites").transaction(
      session,
      async () => {
        posted = null;
        document = await Deposit.findById(depositId).session(session).lean();
        if (!document) throw new AppError(404, "errors.not_found");
        if (document.status !== "pending") {
          if (document.status !== input.status) throw new AppError(409, "deposits.already_reviewed");
          result = { deposit: serialize(document, true), replayed: true };
          return;
        }
        if (input.status === "approved" && new Date(document.expiresAt).getTime() <= Date.now())
          throw new AppError(409, "deposits.expired");
        if (input.status === "approved") {
          const values = wallet.validate(String(document.user), String(req.user._id), {
            type: "credit",
            amount: document.amount,
            reason: (document.reference + " · " + input.reason.trim()).slice(0, 500),
            idempotencyKey: "deposit_" + depositId
          });
          // Source binding prevents collisions with manually submitted adjustment keys.
          values.source = "deposit";
          values.sourceId = depositId;
          values.fingerprint = crypto
            .createHash("sha256")
            .update(values.fingerprint + "deposit" + depositId)
            .digest("hex");
          posted = await wallet.postInSession(req, values, session);
        }
        const updated = await Deposit.findOneAndUpdate(
          { _id: depositId, status: "pending" },
          {
            $set: {
              status: input.status,
              reviewReason: input.reason.trim(),
              reviewer: req.user._id,
              reviewedAt: new Date(),
              transaction: posted?.result.transaction.id || null
            }
          },
          { returnDocument: "after", session, runValidators: true }
        ).lean();
        if (!updated) throw new AppError(409, "deposits.already_reviewed");
        document = updated;
        await audit(req, document, input.status, session, {
          transactionId: document.transaction ? String(document.transaction) : null,
          reason: input.reason.trim()
        });
        await notice(document, input.status, session);
        result = { deposit: serialize(document, true), replayed: false };
      },
      { writeConcern: { w: "majority" }, readConcern: { level: "snapshot" }, maxCommitTimeMS: 10000 }
    );
  } catch (error) {
    if (error.code === 11000 && attempt < 3) return await review(req, depositId, input, attempt + 1);
    throw error;
  } finally {
    await session.endSession();
  }
  if (!result.replayed) {
    changed(document);
    if (posted && !posted.result.replayed)
      await wallet.publish(
        {
          user: document.user,
          sequence: posted.result.transaction.sequence,
          _id: posted.result.transaction.id
        },
        posted.notice,
        req
      );
  }
  return result;
}
module.exports = { settings, saveSettings, validateSettings, validateRequest, serialize, create, list, review };
