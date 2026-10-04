const crypto = require("crypto");
const Outbox = require("../models/EmailOutbox");
const email = require("./email");
const secretCrypto = require("./secretCrypto");
const logger = require("./logger");
const AppError = require("./appError");
let timer = null,
  pending = null,
  stopping = false;
const changed = () => require("./realtime").emitLocalPermission?.("email.read", "email:outbox", {});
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
    try {
      const message = JSON.parse(secretCrypto.decrypt(item.payload));
      await email.send({ ...message, messageId: `<app-${item._id}@outbox.local>` });
      await Outbox.updateOne(
        { _id: item._id, leaseOwner: owner, status: "running" },
        {
          $set: { status: "sent", sentAt: new Date(), payload: "", lastError: "" },
          $unset: { leaseUntil: 1, leaseOwner: 1 }
        }
      );
    } catch (error) {
      const exhausted = item.attempts >= 5;
      await Outbox.updateOne(
        { _id: item._id, leaseOwner: owner, status: "running" },
        {
          $set: {
            status: exhausted ? "failed" : "pending",
            nextAttemptAt: new Date(Date.now() + Math.min(15 * 60000, 60000 * 2 ** (item.attempts - 1))),
            lastError: String(logger.clean(error)?.message || "delivery_failed").slice(0, 500)
          },
          $unset: { leaseUntil: 1, leaseOwner: 1 }
        }
      );
    }
    changed();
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
async function drain() {
  await pending;
}
module.exports = { drain, enqueue, tick, start, stop, act };
