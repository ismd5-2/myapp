"use strict";
const crypto = require("node:crypto");
const sanitize = require("sanitize-html");
const { parseDocument, DomUtils } = require("htmlparser2");
const Outbox = require("../models/EmailOutbox");
const User = require("../models/User");
const secret = require("./secretCrypto");
const layout = require("./emailLayout");
const logger = require("./logger");
const validation = require("./validation");
const tablePresentation = require("./tablePresentation");
const AppError = require("./appError");
const DAY = 86400000;
const changed = () => require("./realtime").emitLocalPermission?.("email.read", "email:outbox", {});
const address = /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const displayStatus = status =>
  ({ batch_pending: "pending", batch_running: "running", batch_failed: "failed", batch_unknown: "unknown" })[status] ||
  status;
const displayItem = item => ({ ...item, status: displayStatus(item.status) });
let indexesReady;
function ensureIndexes() {
  if (!indexesReady)
    indexesReady = Outbox.createIndexes().catch(error => {
      indexesReady = null;
      throw error;
    });
  return indexesReady;
}
function normalize(input = {}) {
  const subject = String(input.subject || "").trim();
  if (!subject || subject.length > 500 || /[\r\n\0]/.test(subject) || !["selected", "all"].includes(input.mode))
    throw new AppError(400, "errors.validation");
  let ids = [];
  if (input.mode === "selected") {
    if (!Array.isArray(input.userIds) || !input.userIds.length || input.userIds.length > 10000)
      throw new AppError(400, "errors.validation");
    ids = [...new Set(input.userIds.map(id => String(validation.objectId(id))))].sort();
  }
  const source = String(input.html || "").trim();
  // A shared encrypted Mongo document holds the content once; its BSON envelope must fit.
  if (!source) throw new AppError(400, "errors.validation");
  const html = sanitize(source, {
    allowedTags: [...sanitize.defaults.allowedTags, "img"],
    allowedAttributes: {
      "*": ["style", "class", "align", "valign", "width", "height", "dir", "lang", "title", "role", "aria-label"],
      a: ["href", "target", "rel"],
      img: ["src", "alt"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan", "scope"],
      table: ["cellspacing", "cellpadding", "border"]
    },
    allowedSchemes: ["https", "http", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: {
      "*": (tagName, attribs) => {
        if (attribs.style && /expression|(?:java|vb)script\s*:|behavior\s*:|-moz-binding|@import/i.test(attribs.style))
          delete attribs.style;
        if (tagName === "a") attribs.rel = "noopener noreferrer";
        return { tagName, attribs };
      }
    }
  });
  if (!html.trim()) throw new AppError(400, "errors.validation");
  const text =
    DomUtils.textContent(parseDocument(html.replace(/<br\s*\/?>|<\/(?:p|div|h[1-6]|tr)>/gi, "\n"))).trim() || subject;
  const message = { subject, html: layout.render({ subject, bodyHtml: html }), text, preformatted: true };
  // Leave room for encryption/base64 and metadata in Mongo's 16 MiB BSON document.
  if (Buffer.byteLength(JSON.stringify(message)) > 10 * 1024 * 1024)
    throw new AppError(400, "email_batches.content_too_large");
  return { mode: input.mode, userIds: ids, message };
}
function filter(batch) {
  return {
    email: { $regex: address },
    createdAt: { $lte: batch.snapshotAt },
    _id: {
      ...(batch.mode === "selected" ? { $in: batch.userIds } : {}),
      $lte: batch.upperBound,
      ...(batch.cursor ? { $gt: batch.cursor } : {})
    }
  };
}
async function recipients(input) {
  const q = String(input.q || "")
    .trim()
    .slice(0, 100);
  const where = { email: { $regex: address } };
  if (q) where.$or = ["name", "email", "username"].map(key => ({ [key]: new RegExp(validation.escapeRegex(q), "i") }));
  return listPage(User, where, input, row => row, "name email username");
}
async function preview(input) {
  const draft = normalize(input),
    snapshotAt = new Date();
  const last = await User.findOne({ email: { $regex: address } })
    .sort({ _id: -1 })
    .select("_id")
    .lean();
  if (!last) throw new AppError(400, "email_batches.no_recipients");
  const batch = { mode: draft.mode, userIds: draft.userIds, snapshotAt, upperBound: last._id };
  const total = await User.countDocuments(filter(batch));
  if (!total || (draft.mode === "selected" && total !== draft.userIds.length))
    throw new AppError(400, "email_batches.no_recipients");
  return { draft, batch, total };
}
async function create(input, actor) {
  await ensureIndexes();
  if (typeof input.requestKey !== "string" || !/^[a-zA-Z0-9_-]{16,100}$/.test(input.requestKey))
    throw new AppError(400, "errors.validation");
  const draft = normalize(input);
  const requestKey = crypto
    .createHash("sha256")
    .update(String(actor) + ":" + input.requestKey)
    .digest("hex");
  const contentHash = crypto.createHash("sha256").update(JSON.stringify(draft)).digest("hex");
  const previous = await Outbox.findOne({ requestKey }).lean();
  if (previous) {
    if (previous.batch?.contentHash !== contentHash) throw new AppError(409, "errors.conflict");
    return (await summaries([previous]))[0];
  }
  const { batch, total } = await preview(input);
  if (input.expectedTotal !== total) throw new AppError(409, "email_batches.recipients_changed");
  const now = Date.now();
  let item;
  try {
    item = await Outbox.create({
      to: String(total),
      subject: draft.message.subject,
      kind: "admin-batch",
      status: "batch",
      payload: secret.encrypt(JSON.stringify(draft.message)),
      requestKey,
      batch: { ...batch, total, contentHash, actor, prepared: false, cancelled: false },
      expiresAt: new Date(now + 7 * DAY),
      purgeAt: new Date(now + 14 * DAY)
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    item = await Outbox.findOne({ requestKey });
    if (item?.batch?.contentHash !== contentHash) throw new AppError(409, "errors.conflict");
  }
  changed();
  return (await summaries([await Outbox.findById(item._id).lean()]))[0];
}
async function summaries(items, { includeObservedAt = false } = {}) {
  const ids = items.filter(i => i.batch).map(i => i._id);
  if (!ids.length) return items.map(displayItem);
  const counts = await Outbox.aggregate([
    { $match: { batchParent: { $in: ids } } },
    {
      $group: {
        _id: { parent: "$batchParent", status: "$status" },
        count: { $sum: 1 },
        ...(includeObservedAt && { lastUpdate: { $max: "$updatedAt" } })
      }
    }
  ]);
  const grouped = new Map(ids.map(id => [String(id), {}]));
  const updates = new Map();
  for (const row of counts) {
    const id = String(row._id.parent);
    grouped.get(id)[displayStatus(row._id.status)] = row.count;
    if (includeObservedAt && row.lastUpdate > (updates.get(id) || 0)) updates.set(id, row.lastUpdate);
  }
  return items.map(item => {
    if (!item.batch) return displayItem(item);
    const counts = grouped.get(String(item._id)),
      total = Object.values(counts).reduce((a, b) => a + b, 0);
    const state = item.batch.cancelled
      ? "cancelled"
      : item.status === "expired"
        ? "expired"
        : !item.batch.prepared
          ? item.status === "batch_failed"
            ? "failed"
            : "pending"
          : counts.pending || counts.running
            ? "running"
            : counts.unknown
              ? "unknown"
              : counts.failed
                ? "failed"
                : counts.expired
                  ? "expired"
                  : counts.cancelled || !total
                    ? "cancelled"
                    : "sent";
    return {
      ...item,
      status: state,
      ...(includeObservedAt && {
        observedAt: new Date(Math.max(item.updatedAt?.getTime() || 0, updates.get(String(item._id))?.getTime() || 0))
      }),
      batch: {
        mode: item.batch.mode,
        selected: item.batch.total,
        skipped: item.batch.prepared ? Math.max(0, item.batch.total - total) : 0,
        total: item.batch.prepared ? total : item.batch.total,
        prepared: item.batch.prepared,
        counts
      }
    };
  });
}
async function prepare() {
  await ensureIndexes();
  const owner = crypto.randomUUID(),
    now = new Date();
  const parent = await Outbox.findOneAndUpdate(
    {
      batch: { $exists: true },
      "batch.prepared": false,
      "batch.cancelled": false,
      status: { $in: ["batch", "batch_preparing"] },
      expiresAt: { $gt: now },
      $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }]
    },
    { $set: { status: "batch_preparing", leaseOwner: owner, leaseUntil: new Date(Date.now() + 120000) } },
    { returnDocument: "after", sort: { _id: 1 } }
  );
  if (!parent) return;
  try {
    const users = await User.find(filter(parent.batch)).sort({ _id: 1 }).limit(100).select("_id email").lean();
    if (await Outbox.exists({ _id: parent._id, "batch.cancelled": true })) return;
    if (users.length) {
      await Outbox.bulkWrite(
        users.map(user => ({
          updateOne: {
            filter: { batchParent: parent._id, recipientUser: user._id },
            update: {
              $setOnInsert: {
                to: user.email,
                subject: parent.subject,
                kind: "admin-batch-delivery",
                payload: secret.encrypt(JSON.stringify({ batchParent: String(parent._id) })),
                batchParent: parent._id,
                recipientUser: user._id,
                priority: 10,
                status: "batch_pending",
                attempts: 0,
                nextAttemptAt: now,
                expiresAt: parent.expiresAt,
                purgeAt: parent.purgeAt
              }
            },
            upsert: true
          }
        })),
        { ordered: false }
      );
    }
    if (await Outbox.exists({ _id: parent._id, "batch.cancelled": true })) {
      await Outbox.updateMany(
        { batchParent: parent._id, status: "batch_pending" },
        { $set: { status: "cancelled", payload: "" } }
      );
      return;
    }
    await Outbox.updateOne(
      { _id: parent._id, leaseOwner: owner },
      {
        $set: {
          ...(users.length ? { "batch.cursor": users.at(-1)._id } : {}),
          "batch.prepared": users.length < 100,
          status: "batch",
          lastError: ""
        }
      }
    );
  } catch (error) {
    await Outbox.updateOne(
      { _id: parent._id, leaseOwner: owner },
      { $set: { status: "batch_failed", lastError: String(logger.clean(error)?.message || "batch_prepare_failed") } }
    );
  } finally {
    await Outbox.updateOne({ _id: parent._id, leaseOwner: owner }, { $unset: { leaseOwner: 1, leaseUntil: 1 } });
    changed();
  }
}
async function message(item) {
  if (!item.batchParent) return JSON.parse(secret.decrypt(item.payload));
  const parent = await Outbox.findById(item.batchParent).select("+payload").lean();
  if (!parent || parent.batch?.cancelled || parent.expiresAt <= new Date()) return null;
  return { ...JSON.parse(secret.decrypt(parent.payload)), to: item.to };
}
async function listPage(model, where, input, serialize, select) {
  const limit = validation.integer(input.limit, { min: 1, max: 100, fallback: 10 });
  if (input.cursor) where._id = { $lt: validation.objectId(input.cursor) };
  return tablePresentation.mongoPage(model, where, input, { limit, serialize, select });
}
async function listRecipients(id, input = {}) {
  const { status } = input;
  const parent = await Outbox.findById(id).lean();
  if (!parent?.batch) throw new AppError(404, "errors.not_found");
  const where = { batchParent: parent._id };
  const search = tablePresentation.pattern(input.q);
  if (search) where.to = search;
  if (status) {
    if (!["pending", "running", "sent", "failed", "unknown", "expired", "cancelled"].includes(status))
      throw new AppError(400, "errors.validation");
    where.status = ["pending", "running", "failed", "unknown"].includes(status) ? "batch_" + status : status;
  }
  return listPage(Outbox, where, input, displayItem);
}
async function act(id, action) {
  const parent = await Outbox.findOne({ _id: id, batch: { $exists: true } }).lean();
  if (!parent) throw new AppError(404, "errors.not_found");
  const now = new Date();
  if (action === "retry") {
    if (parent.batch.cancelled || parent.expiresAt <= now) throw new AppError(409, "email_service.outbox_conflict");
    await Outbox.updateMany(
      { batchParent: parent._id, status: "batch_failed", expiresAt: { $gt: now } },
      { $set: { status: "batch_pending", attempts: 0, lastError: "", nextAttemptAt: now } }
    );
    await Outbox.updateOne({ _id: parent._id, "batch.cancelled": false }, { $set: { status: "batch", lastError: "" } });
  } else if (action === "cancel") {
    await Outbox.updateOne({ _id: parent._id }, { $set: { "batch.cancelled": true, status: "cancelled" } });
    await Outbox.updateMany(
      { batchParent: parent._id, status: { $in: ["batch_pending", "batch_failed"] } },
      { $set: { status: "cancelled", payload: "" } }
    );
  } else throw new AppError(400, "errors.validation");
  changed();
  return (await summaries([await Outbox.findById(id).lean()]))[0];
}
async function remove(id) {
  const parent = await Outbox.findById(id).lean(),
    now = new Date();
  if (parent?.leaseUntil > now || (await Outbox.exists({ batchParent: id, status: "batch_running" })))
    throw new AppError(409, "email_service.outbox_conflict");
  await act(id, "cancel");
  if (
    (await Outbox.exists({ _id: id, leaseUntil: { $gt: new Date() } })) ||
    (await Outbox.exists({ batchParent: id, status: "batch_running" }))
  )
    throw new AppError(409, "email_service.outbox_conflict");
  await Outbox.deleteMany({ batchParent: id });
  await Outbox.deleteOne({ _id: id });
  changed();
  return { id: String(id), deleted: true };
}
async function actRecipient(id, action, { acknowledgeDuplicateRisk = false } = {}) {
  if (!["retry", "cancel"].includes(action)) throw new AppError(400, "errors.validation");
  const item = await Outbox.findById(id).lean();
  if (item?.status === "batch_unknown" && action === "retry" && !acknowledgeDuplicateRisk)
    throw new AppError(409, "nc.email_retry_unknown");
  const parent = item?.batchParent && (await Outbox.findById(item.batchParent).lean());
  if (!parent || (action === "retry" && (parent.batch?.cancelled || parent.expiresAt <= new Date())))
    throw new AppError(409, "email_service.outbox_conflict");
  const patch =
    action === "retry"
      ? { status: "batch_pending", attempts: 0, nextAttemptAt: new Date(), lastError: "" }
      : { status: "cancelled", payload: "" };
  const updated = await Outbox.findOneAndUpdate(
    {
      _id: id,
      status: { $in: ["batch_pending", "batch_failed", "batch_unknown"] },
      ...(action === "retry" ? { expiresAt: { $gt: new Date() } } : {})
    },
    { $set: patch },
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw new AppError(409, "email_service.outbox_conflict");
  changed();
  return displayItem(updated);
}
module.exports = {
  actRecipient,
  normalize,
  recipients,
  preview,
  create,
  summaries,
  prepare,
  message,
  listRecipients,
  act,
  remove
};
