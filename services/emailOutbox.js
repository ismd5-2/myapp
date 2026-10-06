const crypto = require("crypto");
const Outbox = require("../models/EmailOutbox");
const EmailLog = require("../models/EmailLog");
const email = require("./email");
const secretCrypto = require("./secretCrypto");
const logger = require("./logger");
const AppError = require("./appError");
let timer = null,
  pending = null,
  stopping = false;
const changed = () => require("./realtime").emitLocalPermission?.("email.read", "email:outbox", {});
const deliveryInfo = info => ({
  messageId: String(info?.messageId || ""),
  accepted: (info?.accepted || []).map(String),
  rejected: (info?.rejected || []).map(String),
  response: String(info?.response || "")
});
const deliveryError = error => {
  const detail = logger.clean(error) || {};
  return [
    detail.code,
    detail.message,
    detail.responseCode ? "SMTP " + detail.responseCode : "",
    detail.command ? "command=" + detail.command : "",
    detail.response
  ]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 2000);
};
function stableMessageId(item) {
  const fromEmail = String(email.smtpSettings().fromEmail || "");
  const domain = String(fromEmail.split("@").pop() || "")
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "");
  return `<app-${item._id}@${domain || "localhost"}>`;
}
async function enqueue(message, { kind = "message", expiresAt = new Date(Date.now() + 86400000) } = {}) {
  const payload = secretCrypto.encrypt(JSON.stringify(message));
  const item = await Outbox.create({
    to: String(message.to),
    subject: String(message.subject || ""),
    kind,
    payload,
    expiresAt,
    purgeAt: new Date(Date.now() + 7 * 86400000)
  });
  changed();
  return { queued: true, id: String(item._id) };
}
async function deliver(item, owner, { manual = false } = {}) {
  try {
    const message = JSON.parse(secretCrypto.decrypt(item.payload));
    const info = await email.send({ ...message, messageId: stableMessageId(item) });
    await Outbox.updateOne(
      { _id: item._id, leaseOwner: owner, status: "running" },
      {
        $set: { status: "sent", sentAt: new Date(), payload: "", lastError: "" },
        $unset: { leaseUntil: 1, leaseOwner: 1 }
      }
    );
    changed();
    return { item: await Outbox.findById(item._id).lean(), delivery: deliveryInfo(info) };
  } catch (error) {
    const details = deliveryError(error) || "delivery_failed";
    const exhausted = manual || item.attempts >= 5;
    await Outbox.updateOne(
      { _id: item._id, leaseOwner: owner, status: "running" },
      {
        $set: {
          status: exhausted ? "failed" : "pending",
          nextAttemptAt: new Date(Date.now() + Math.min(15 * 60000, 60000 * 2 ** Math.max(item.attempts - 1, 0))),
          lastError: details
        },
        $unset: { leaseUntil: 1, leaseOwner: 1 }
      }
    );
    changed();
    if (manual) throw new AppError(502, "Lỗi gửi email: " + details, {}, { cause: error });
    return null;
  }
}
async function work() {
  if (Outbox.db.readyState !== 1) return;
  const now = new Date();
  await Outbox.updateMany(
    {
      expiresAt: { $lte: now },
      $or: [{ status: { $in: ["pending", "failed"] } }, { status: "running", leaseUntil: { $lte: now } }]
    },
    { $set: { status: "expired", payload: "" } }
  );
  await Outbox.updateMany(
    { status: "running", leaseUntil: { $lte: now }, attempts: { $gte: 5 } },
    { $set: { status: "failed", lastError: "delivery_attempts_exhausted" } }
  );
  if (!email.smtpSettings().host || !email.smtpSettings().from) return;
  for (let count = 0; count < 20 && !stopping; count++) {
    if (await require("./operationLock").active()) return;
    const owner = crypto.randomUUID();
    const item = await Outbox.findOneAndUpdate(
      {
        expiresAt: { $gt: new Date() },
        $or: [
          { status: "pending", nextAttemptAt: { $lte: new Date() } },
          { status: "running", leaseUntil: { $lt: new Date() } }
        ]
      },
      {
        $set: { status: "running", leaseOwner: owner, leaseUntil: new Date(Date.now() + 120000) },
        $inc: { attempts: 1 }
      },
      { new: true, sort: { nextAttemptAt: 1 } }
    ).select("+payload");
    if (!item) return;
    await deliver(item, owner);
  }
}
function tick() {
  if (pending) return pending;
  pending = work()
    .catch(error => logger.warn("email.outbox_failed", { error }))
    .finally(() => (pending = null));
  return pending;
}
function start() {
  if (timer) return;
  stopping = false;
  timer = setInterval(tick, 15000);
  timer.unref();
  tick();
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
async function act(id, action) {
  const item = await Outbox.findOneAndUpdate(
    {
      _id: id,
      status: { $in: ["pending", "failed"] },
      ...(action === "retry" ? { expiresAt: { $gt: new Date() } } : {})
    },
    {
      $set:
        action === "retry"
          ? { status: "pending", attempts: 0, nextAttemptAt: new Date(), lastError: "" }
          : { status: "cancelled", payload: "" }
    },
    { new: true }
  );
  if (!item) throw new AppError(409, "email_service.outbox_conflict");
  changed();
  return item;
}
async function details(id) {
  const item = await Outbox.findById(id).select("+payload").lean();
  if (!item) throw new AppError(404, "errors.page_not_found");
  let message = null,
    payloadError = "";
  if (item.payload) {
    try {
      message = JSON.parse(secretCrypto.decrypt(item.payload));
    } catch (error) {
      payloadError = deliveryError(error) || "payload_decrypt_failed";
    }
  }
  const log = await EmailLog.findOne({
    messageId: { $regex: "^<app-" + String(item._id) + "@" }
  })
    .sort({ _id: -1 })
    .lean();
  const { payload, ...safe } = item;
  return { ...safe, message, payloadError, delivery: log || null };
}
async function sendNow(id) {
  const now = new Date();
  await Outbox.updateOne(
    { _id: id, status: "failed", expiresAt: { $gt: now } },
    { $set: { status: "pending", attempts: 0, nextAttemptAt: now, lastError: "" } }
  );
  const owner = crypto.randomUUID();
  const item = await Outbox.findOneAndUpdate(
    { _id: id, status: "pending", expiresAt: { $gt: now } },
    {
      $set: { status: "running", leaseOwner: owner, leaseUntil: new Date(Date.now() + 120000) },
      $inc: { attempts: 1 }
    },
    { new: true }
  ).select("+payload");
  if (!item) throw new AppError(409, "email_service.outbox_conflict");
  return deliver(item, owner, { manual: true });
}
async function remove(id) {
  const item = await Outbox.findOneAndDelete({ _id: id, status: { $ne: "running" } }).lean();
  if (!item) {
    if (await Outbox.exists({ _id: id })) throw new AppError(409, "email_service.outbox_conflict");
    throw new AppError(404, "errors.page_not_found");
  }
  changed();
  return { id: String(item._id), deleted: true };
}
async function drain() {
  await pending;
}
module.exports = { drain, enqueue, tick, start, stop, act, details, sendNow, remove };
