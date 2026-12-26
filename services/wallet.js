const mongoose = require("mongoose");
const crypto = require("crypto");
const Wallet = require("../models/Wallet");
const Transaction = require("../models/WalletTransaction");
const User = require("../models/User");
const Audit = require("../models/AuditLog");
const Notification = require("../models/Notification");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const preferences = require("./notificationPreferences");
const notifications = require("./notification");
const realtime = require("./realtime");
const logger = require("./logger");
const tablePresentation = require("./tablePresentation");
const MAX_BALANCE = 1_000_000_000_000;

function objectId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError(400, "errors.validation");
  return value.toLowerCase();
}
function validate(userId, actorId, input) {
  const user = objectId(userId),
    actor = objectId(actorId);
  if (!input || !["credit", "debit"].includes(input.type)) throw new AppError(400, "errors.validation");
  if (
    typeof input.amount !== "number" ||
    !Number.isSafeInteger(input.amount) ||
    input.amount < 1 ||
    input.amount > MAX_BALANCE
  )
    throw new AppError(400, "wallet.invalid_amount");
  if (typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 500)
    throw new AppError(400, "wallet.reason_required");
  if (typeof input.idempotencyKey !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.idempotencyKey))
    throw new AppError(400, "wallet.invalid_request_key");
  const values = {
    user,
    actor,
    type: input.type,
    amount: input.amount,
    reason: input.reason.trim(),
    idempotencyKey: input.idempotencyKey
  };
  values.fingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify([user, actor, values.type, values.amount, values.reason, "VND"]))
    .digest("hex");
  return values;
}
function snapshot(value, userId) {
  return {
    userId: String(userId),
    currency: "VND",
    balance: value?.balance || 0,
    revision: value?.revision || 0,
    updatedAt: value?.updatedAt || null
  };
}
function serialize(entry, admin = false) {
  const data = {
    id: String(entry._id),
    sequence: entry.sequence,
    type: entry.type,
    source: entry.source,
    currency: entry.currency,
    amount: entry.amount,
    balanceBefore: entry.balanceBefore,
    balanceAfter: entry.balanceAfter,
    reason: entry.reason,
    createdAt: entry.createdAt
  };
  if (admin) {
    data.userId = String(entry.user);
    data.actorId = String(entry.actor);
  }
  return data;
}
async function get(userId) {
  objectId(String(userId));
  return snapshot(await Wallet.findOne({ user: userId }).lean(), userId);
}
async function history(userId, query = {}, admin = false) {
  objectId(String(userId));
  const cursor = query.cursor === undefined ? query.before : query.cursor;
  if (query.before !== undefined && query.cursor !== undefined && String(query.before) !== String(query.cursor))
    throw new AppError(400, "errors.validation");
  const before = cursor === undefined ? undefined : Number(cursor);
  if (
    (cursor !== undefined && typeof cursor !== "string" && typeof cursor !== "number") ||
    (cursor !== undefined && !/^[1-9]\d*$/.test(String(cursor))) ||
    (before !== undefined && (!Number.isSafeInteger(before) || before < 1))
  )
    throw new AppError(400, "errors.validation");
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (
    (query.limit !== undefined && typeof query.limit !== "string" && typeof query.limit !== "number") ||
    (query.limit !== undefined && !/^[1-9]\d*$/.test(String(query.limit))) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new AppError(400, "errors.validation");
  const filter = { user: userId, ...(before === undefined ? {} : { sequence: { $lt: before } }) };
  const offset = tablePresentation.offset(query, limit);
  const search = tablePresentation.pattern(query.q);
  if (search) {
    filter.$or = [{ reason: search }, { type: search }, { source: search }];
    const input = query.q.trim();
    const sequence = Number(input.replace(/^#/, ""));
    if (Number.isSafeInteger(sequence) && sequence > 0) filter.$or.push({ sequence });
    if (/^[a-f0-9]{24}$/i.test(input)) filter.$or.push({ _id: input });
  }
  if (offset !== null) {
    const [items, total] = await Promise.all([
      Transaction.find(filter).sort({ sequence: -1 }).skip(offset).limit(limit).lean(),
      Transaction.countDocuments(filter)
    ]);
    return { items: items.map(item => serialize(item, admin)), total };
  }
  const rows = await Transaction.find(filter)
    .sort({ sequence: -1 })
    .limit(limit + 1)
    .lean();
  const items = rows.slice(0, limit);
  const next = rows.length > limit ? items.at(-1).sequence : null;
  return query.cursor !== undefined
    ? { items: items.map(item => serialize(item, admin)), next, nextCursor: next, hasMore: next !== null }
    : { items: items.map(item => serialize(item, admin)), next };
}
async function list(query = {}) {
  const page = Number(query.page || 1);
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000 ||
    (query.search !== undefined && typeof query.search !== "string")
  )
    throw new AppError(400, "errors.validation");
  const search = (query.search || "").trim();
  if (search.length > 100) throw new AppError(400, "errors.validation");
  const pattern = Array.from(search)
    .map(char => ("\\^$.*+?()[]{}|".includes(char) ? "\\" + char : char))
    .join("");
  const filter = search
    ? { $or: ["name", "email", "username"].map(key => ({ [key]: { $regex: pattern, $options: "i" } })) }
    : {};
  const cursorMode = query.mode === "cursor" || query.cursor !== undefined;
  if ((query.mode !== undefined && query.mode !== "cursor") || (cursorMode && query.page !== undefined))
    throw new AppError(400, "errors.validation");
  if (query.cursor !== undefined) {
    objectId(query.cursor);
    filter._id = { $gt: query.cursor };
  }
  const resultQuery = User.find(filter).select("name email username").sort({ _id: 1 });
  if (!cursorMode) resultQuery.skip((page - 1) * limit);
  const [rows, total] = await Promise.all([
    resultQuery.limit(limit + 1).lean(),
    !cursorMode && query.count === "1" ? User.countDocuments(filter) : null
  ]);
  const users = rows.slice(0, limit);
  const wallets = await Wallet.find({ user: { $in: users.map(user => user._id) } }).lean();
  const byUser = new Map(wallets.map(value => [String(value.user), value]));
  return {
    items: users.map(user => ({
      id: String(user._id),
      name: user.name,
      email: user.email,
      username: user.username,
      wallet: snapshot(byUser.get(String(user._id)), user._id)
    })),
    page,
    ...(total === null ? {} : { total }),
    hasMore: rows.length > limit,
    ...(cursorMode ? { nextCursor: rows.length > limit ? String(users[users.length - 1]._id) : null } : {})
  };
}
function replay(entry, values) {
  if (entry.fingerprint !== values.fingerprint) throw new AppError(409, "wallet.request_conflict");
  return { transaction: serialize(entry, true), replayed: true };
}
async function publish(entry, notice, req) {
  try {
    const event = { userId: String(entry.user), revision: entry.sequence };
    realtime.emitLocalUser(entry.user, "wallet:changed", event);
    realtime.emitLocalPermission("wallets.read", "admin:wallet-changed", event);
    realtime.emitLocalPermission("audit.read", "admin:audit", { resource: "wallet" });
    if (notice?.visible)
      realtime.emitLocalUser(entry.user, "notification:new", notifications.serialize(notice, req.lang || "vi"));
  } catch (error) {
    logger.warn("wallet.realtime_failed", { error: error.message });
  }
}
// Internal posting primitive. Caller owns the transaction and policy checks.
async function postInSession(req, values, session) {
  const identity = { actor: values.actor, idempotencyKey: values.idempotencyKey };
  const existing = await Transaction.findOne(identity).select("+fingerprint").session(session).lean();
  if (existing) {
    return { result: replay(existing, values), notice: null };
  }
  const target = await User.findById(values.user)
    .select("settings.notification settings.notificationPreferences")
    .session(session)
    .lean();
  if (!target) throw new AppError(404, "errors.user_not_found");
  let account = await Wallet.findOne({ user: values.user }).session(session).lean();
  if (!account) account = (await Wallet.create([{ user: values.user }], { session }))[0].toObject();
  const balance = account.balance + (values.type === "credit" ? values.amount : -values.amount);
  if (balance < 0) throw new AppError(409, "wallet.insufficient_balance");
  if (!Number.isSafeInteger(balance) || balance > MAX_BALANCE) throw new AppError(409, "wallet.balance_limit");
  const revision = account.revision + 1;
  const changed = await Wallet.updateOne(
    { _id: account._id, revision: account.revision },
    { $set: { balance, revision } },
    { session, runValidators: true }
  );
  if (changed.modifiedCount !== 1) throw new AppError(409, "wallet.concurrent_change");
  const entry = (
    await Transaction.create(
      [{ ...values, sequence: revision, balanceBefore: account.balance, balanceAfter: balance }],
      { session }
    )
  )[0];
  await Audit.create(
    [
      {
        actor: values.actor,
        action: "wallet." + values.type,
        resource: "wallet",
        target: values.user,
        requestId: String(req.id || req.requestId || "").slice(0, 160),
        before: { balance: account.balance, revision: account.revision },
        after: { balance, revision },
        metadata: {
          transactionId: String(entry._id),
          amount: values.amount,
          currency: "VND",
          reason: values.reason
        }
      }
    ],
    { session }
  );
  const notice = (
    await Notification.create(
      [
        {
          user: values.user,
          type: "info",
          category: "account",
          source: "system",
          visible: preferences.effective(target).account.inApp,
          titleKey: "wallet.notice_title",
          messageKey: "wallet.notice_" + values.type,
          params: { amount: values.amount, balance, reason: values.reason },
          data: { url: "/wallet", transactionId: String(entry._id) },
          dedupeKey: "wallet:" + entry._id
        }
      ],
      { session }
    )
  )[0];
  return { result: { transaction: serialize(entry, true), replayed: false }, notice };
}
async function adjust(req, userId, input) {
  if (!permissions.can(req.user, "wallets.write")) throw new AppError(403, "errors.forbidden");
  const values = validate(String(userId), String(req.user._id), input);
  // Collection/index creation happens outside the transaction, including empty/new installs.
  await Promise.all([Wallet.init(), Transaction.init(), Audit.init(), Notification.init()]);
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== "isdbgrid") throw new AppError(503, "wallet.transactions_unavailable");
  const identity = { actor: values.actor, idempotencyKey: values.idempotencyKey };
  for (let attempt = 0; attempt < 4; attempt++) {
    const session = await mongoose.startSession();
    let result, notice;
    try {
      await require("./backgroundWrites").transaction(
        session,
        async () => {
          result = null;
          notice = null;
          const posted = await postInSession(req, values, session);
          result = posted.result;
          notice = posted.notice;
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, maxCommitTimeMS: 10000 }
      );
      if (!result.replayed)
        await publish(
          {
            ...result.transaction,
            _id: result.transaction.id,
            user: values.user,
            sequence: result.transaction.sequence
          },
          notice,
          req
        );
      return result;
    } catch (error) {
      if (error.code === 11000) {
        const existing = await Transaction.findOne(identity).select("+fingerprint").lean();
        if (existing) return replay(existing, values);
        if (attempt < 3) continue; // Concurrent first creation of a wallet, safely retry the aborted transaction.
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }
  throw new AppError(409, "wallet.concurrent_change");
}
module.exports = { get, history, list, adjust, validate, serialize, MAX_BALANCE, postInSession, publish };
