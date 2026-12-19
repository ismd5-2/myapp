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
async function enqueue(
  message,
  { kind = "message", expiresAt = new Date(Date.now() + 86400000), requestKey, recipientUser } = {}
) {
  const values = {
    to: String(message.to),
    subject: String(message.subject || ""),
    kind,
    recipientUser,
    payload: secretCrypto.encrypt(JSON.stringify(message)),
    expiresAt,
    purgeAt: new Date((requestKey ? Math.max(Date.now(), expiresAt.getTime()) : Date.now()) + 7 * 86400000)
  };
  let item;
  if (requestKey) {
    try {
      item = await Outbox.findOneAndUpdate(
        { requestKey },
        { $setOnInsert: { ...values, requestKey } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, runValidators: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      item = await Outbox.findOne({ requestKey });
      if (!item) throw error;
    }
  } else {
    item = await Outbox.create(values);
  }
  changed();
  return { queued: true, id: String(item._id) };
}
async function deliver(item, owner, { manual = false } = {}) {
  let accepted = false;
  try {
    const eligible =
      !item.recipientUser ||
      !item.kind?.startsWith("support_") ||
      (await require("./support/delivery").emailEligible(item));
    const message = eligible && (await require("./emailBatches").message(item));
    if (!message) {
      await Outbox.updateOne(
        { _id: item._id, leaseOwner: owner, status: item.status },
        { $set: { status: "cancelled", payload: "" }, $unset: { leaseUntil: 1, leaseOwner: 1 } }
      );
      changed();
      return { item: await Outbox.findById(item._id).lean(), delivery: null, cancelled: true };
    }
    const info = await email.send({
      ...message,
      messageId: stableMessageId(item),
      outboxId: item._id,
      batchId: item.batchParent || undefined
    });
    accepted = true;
    await Outbox.updateOne(
      { _id: item._id, leaseOwner: owner, status: item.status },
      {
        $set: { status: "sent", sentAt: new Date(), payload: "", lastError: "" },
        $unset: { leaseUntil: 1, leaseOwner: 1 }
      }
    );
    changed();
    return { item: await Outbox.findById(item._id).lean(), delivery: deliveryInfo(info) };
  } catch (error) {
    const details = deliveryError(error) || "delivery_failed";
    const unknown = accepted || require("./emailDelivery").unknown(error);
    const exhausted = manual || item.attempts >= 5;
    await Outbox.updateOne(
      { _id: item._id, leaseOwner: owner, status: item.status },
      {
        $set: {
          status: unknown
            ? item.batchParent
              ? "batch_unknown"
              : "unknown"
            : exhausted
              ? item.batchParent
                ? "batch_failed"
                : "failed"
              : item.batchParent
                ? "batch_pending"
                : "pending",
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
  if (require("./releaseCheckpoint").peerPaused()) return;
  if (Outbox.db.readyState !== 1 || (await require("./recoveryDispatch").held())) return;
  const now = new Date();
  await Outbox.updateMany(
    {
      expiresAt: { $lte: now },
      $or: [
        { status: { $in: ["pending", "failed", "batch", "batch_pending", "batch_failed"] } },
        { status: "batch_preparing", leaseUntil: { $lte: now } }
      ]
    },
    { $set: { status: "expired", payload: "" } }
  );
  await Outbox.updateMany(
    { batch: { $exists: false }, status: "running", leaseUntil: { $lte: now } },
    { $set: { status: "unknown", lastError: "worker_lost_delivery_unknown" }, $unset: { leaseUntil: 1, leaseOwner: 1 } }
  );
  await Outbox.updateMany(
    { status: "batch_running", leaseUntil: { $lte: now } },
    {
      $set: { status: "batch_unknown", lastError: "worker_lost_delivery_unknown" },
      $unset: { leaseUntil: 1, leaseOwner: 1 }
    }
  );
  const incidentLock = await require("./operationLock").active();
  if (incidentLock && !String(incidentLock.kind || "").startsWith("incident:")) return;
  await require("./emailBatches").prepare();
  if (!email.smtpSettings().host || !email.smtpSettings().from) return;
  for (let count = 0; count < 20 && !stopping; count++) {
    const incidentLock = await require("./operationLock").active();
    if (incidentLock && !String(incidentLock.kind || "").startsWith("incident:")) return;
    const owner = crypto.randomUUID();
    const claim = (pendingStatus, runningStatus) =>
      Outbox.findOneAndUpdate(
        {
          batch: { $exists: false },
          expiresAt: { $gt: new Date() },
          status: pendingStatus,
          nextAttemptAt: { $lte: new Date() }
        },
        {
          $set: { status: runningStatus, leaseOwner: owner, leaseUntil: new Date(Date.now() + 120000) },
          $inc: { attempts: 1 }
        },
        { returnDocument: "after", sort: { priority: 1, nextAttemptAt: 1, _id: 1 } }
      ).select("+payload");
    // Old peers in a rolling upgrade cannot claim namespaced batch states.
    const item = (await claim("pending", "running")) || (await claim("batch_pending", "batch_running"));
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
async function act(id, action, { acknowledgeDuplicateRisk = false } = {}) {
  if (!["retry", "cancel"].includes(action)) throw new AppError(400, "errors.validation");
  const uncertain = await Outbox.exists({ _id: id, status: { $in: ["unknown", "batch_unknown"] } });
  if (uncertain && action === "retry" && !acknowledgeDuplicateRisk) throw new AppError(409, "nc.email_retry_unknown");
  if (await Outbox.exists({ _id: id, batch: { $exists: true } })) return require("./emailBatches").act(id, action);
  if (await Outbox.exists({ _id: id, batchParent: { $type: "objectId" } }))
    return require("./emailBatches").actRecipient(id, action, { acknowledgeDuplicateRisk });
  const item = await Outbox.findOneAndUpdate(
    {
      _id: id,
      status: { $in: ["pending", "failed", "unknown"] },
      ...(action === "retry" ? { expiresAt: { $gt: new Date() } } : {})
    },
    {
      $set:
        action === "retry"
          ? { status: "pending", attempts: 0, nextAttemptAt: new Date(), lastError: "" }
          : { status: "cancelled", payload: "" }
    },
    { returnDocument: "after" }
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
  if (item.payload || item.batchParent) {
    try {
      const source = item.batchParent ? await Outbox.findById(item.batchParent).select("+payload").lean() : item;
      if (source?.payload) message = { ...JSON.parse(secretCrypto.decrypt(source.payload)), to: item.to };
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
  return {
    ...(await require("./emailBatches").summaries([safe]))[0],
    message,
    payloadError,
    delivery: await require("./emailContent").resolve(log || null)
  };
}
async function sendNow(id) {
  await require("./recoveryDispatch").assertReleased();
  if (await Outbox.exists({ _id: id, batch: { $exists: true } }))
    throw new AppError(409, "email_service.outbox_conflict");
  if (await Outbox.exists({ _id: id, batchParent: { $type: "objectId" } }))
    throw new AppError(409, "email_service.outbox_conflict");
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
    { returnDocument: "after" }
  ).select("+payload");
  if (!item) throw new AppError(409, "email_service.outbox_conflict");
  return deliver(item, owner, { manual: true });
}
async function remove(id) {
  if (await Outbox.exists({ _id: id, batch: { $exists: true } })) return require("./emailBatches").remove(id);
  const item = await Outbox.findOneAndDelete({ _id: id, status: { $nin: ["running", "batch_running"] } }).lean();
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
