"use strict";
const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const User = require("../models/User");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const kind = "website.notify";
const schema = new mongoose.Schema({
  _id: String,
  actor: { type: mongoose.Schema.Types.ObjectId, required: true },
  signature: String,
  role: String,
  recipients: [mongoose.Schema.Types.ObjectId],
  draft: mongoose.Schema.Types.Mixed,
  runAt: Date,
  processed: { type: Number, default: 0 },
  skipped: { type: Number, default: 0 },
  total: Number,
  status: { type: String, default: "pending" },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, expires: 0 }
});
schema.index({ actor: 1, createdAt: -1 });
const Delivery = mongoose.models.WebsiteDelivery || mongoose.model("WebsiteDelivery", schema);
const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const invalid = () => new AppError(400, "website_next.invalid");
function authorize(user, role) {
  if (
    !user ||
    user.archivedAt ||
    user.active === false ||
    user.status !== "active" ||
    user.permissions?.login === false ||
    user.accountControl?.lockedUntil > new Date() ||
    !permissions.can(user, "notifications.write") ||
    !permissions.can(user, "users.read") ||
    (role && !permissions.can(user, "users.write"))
  )
    throw new AppError(403, "errors.forbidden");
}
const eligible = () => ({
  archivedAt: null,
  status: "active",
  active: { $ne: false },
  "permissions.login": { $ne: false },
  $or: [{ "accountControl.lockedUntil": null }, { "accountControl.lockedUntil": { $lte: new Date() } }]
});
async function audience(user, role) {
  if (!["admin", "moderator", "user"].includes(role)) throw invalid();
  authorize(user, role);
  const ids = (
    await User.find({ ...eligible(), role })
      .sort({ _id: 1 })
      .limit(5001)
      .select("_id")
      .lean()
  ).map(u => String(u._id));
  if (!ids.length || ids.length > 5000) throw invalid();
  return { ids, total: ids.length, stamp: hash(ids) };
}
function describe(row) {
  return {
    id: row._id,
    role: row.role,
    title: row.draft.title,
    runAt: row.runAt,
    status: row.status,
    total: row.total,
    processed: row.processed,
    skipped: row.skipped
  };
}
const enqueue = (row, session) =>
  require("./jobQueue").enqueueDurable(
    kind,
    { id: row._id, offset: row.processed },
    {
      createdBy: row.actor,
      session,
      delayMs: Math.max(0, row.runAt.getTime() - Date.now())
    }
  );
async function submit(req) {
  const { requestId, role = "", runAt, stamp } = req.body;
  if (typeof requestId !== "string" || !/^[0-9a-f-]{36}$/.test(requestId) || typeof role !== "string") throw invalid();
  authorize(req.user, role);
  const actor = req.user._id;
  const id = hash([String(actor), requestId]);
  const draft = require("./notificationDraft").normalize({
    ...req.body,
    userId: role ? String(actor) : req.body.userId
  });
  const signature = hash([role, draft, runAt]);
  const replay = row => {
    if (!row || row.signature !== signature) throw new AppError(409, "website_next.changed");
    return describe(row);
  };
  const existing = await Delivery.findById(id).lean();
  if (existing) return replay(existing);
  const now = Date.now(),
    at = runAt ? new Date(runAt) : new Date(now);
  if (runAt && (typeof runAt !== "string" || !Number.isFinite(+at) || +at <= now || +at > now + 30 * 86400000))
    throw invalid();
  let recipients = [draft.userId];
  if (role) {
    const group = await audience(req.user, role);
    if (group.stamp !== stamp) throw new AppError(409, "website_next.changed");
    recipients = group.ids;
  } else if (!(await User.exists({ ...eligible(), _id: draft.userId })))
    throw new AppError(404, "errors.user_not_found");
  try {
    return await require("./audit").transaction(
      req,
      {
        action: "notification.schedule",
        resource: "notification",
        target: id,
        metadata: { role, total: recipients.length, runAt: at, category: draft.category }
      },
      async ({ session }) => {
        const [row] = await Delivery.create(
          [{ _id: id, actor, role, runAt: at, recipients, total: recipients.length, draft, signature }],
          { session }
        );
        await enqueue(row, session);
        return describe(row);
      }
    );
  } catch (e) {
    if (e.code === 11000) return replay(await Delivery.findById(id).lean());
    throw e;
  }
}
async function run({ id, offset }, job) {
  job.assertLease();
  const where = { _id: id, processed: offset, status: { $in: ["pending", "processing"] }, runAt: { $lte: new Date() } };
  const row = await Delivery.findOneAndUpdate(
    where,
    { $set: { status: "processing" } },
    { returnDocument: "after" }
  ).lean();
  if (!row) {
    // Legacy retries may already be queued too early. Leave a durable job at
    // the delivery deadline before acknowledging the premature attempt.
    const future = await Delivery.findOne({ ...where, runAt: { $gt: where.runAt.$lte } }).lean();
    if (future) {
      job.assertLease();
      await enqueue(future);
    }
    return;
  }
  const expiresAt = new Date(Date.now() + 90 * 86400000);
  try {
    authorize(await User.findById(row.actor).lean(), row.role);
    const recipients = row.recipients.slice(offset, offset + 25);
    const members = await User.find({
      ...eligible(),
      _id: { $in: recipients },
      ...(row.role ? { role: row.role } : {})
    })
      .select("_id")
      .lean();
    for (const user of members) {
      job.assertLease();
      await require("./notification").create({
        ...row.draft,
        userId: user._id,
        senderId: row.draft.category === "system" ? null : row.actor,
        data: { url: row.draft.url },
        dedupeKey: "website:" + id
      });
    }
    job.assertLease();
    const processed = offset + recipients.length,
      done = processed >= row.total;
    await mongoose.connection.transaction(async session => {
      job.assertLease();
      const advanced = await Delivery.updateOne(
        where,
        {
          $set: { processed, ...(done ? { status: "completed", expiresAt } : {}) },
          $inc: { skipped: recipients.length - members.length }
        },
        { session }
      );
      if (advanced.modifiedCount && !done) await enqueue({ ...row, processed }, session);
    });
  } catch (e) {
    if (e.statusCode === 403 || job.attempt >= job.maxAttempts) {
      job.assertLease();
      await Delivery.updateOne(where, { $set: { status: "failed", expiresAt } });
    }
    if (e.statusCode !== 403) throw e;
  }
}
async function list(actor) {
  return (await Delivery.find({ actor }).sort({ createdAt: -1 }).select("-recipients -signature").limit(20).lean()).map(
    describe
  );
}
async function cancel(req) {
  return require("./audit").transaction(
    req,
    { action: "notification.cancel", resource: "notification", target: req.params.id },
    async ({ session }) => {
      const row = await Delivery.findOneAndUpdate(
        { _id: req.params.id, actor: req.user._id, status: "pending" },
        { $set: { status: "cancelled", expiresAt: new Date(Date.now() + 90 * 86400000) } },
        { session, returnDocument: "after" }
      );
      if (!row) throw new AppError(409, "website_next.changed");
      return describe(row);
    }
  );
}
module.exports = { submit, audience, run, list, cancel, kind };
