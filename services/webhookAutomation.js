"use strict";
const crypto = require("node:crypto");
const Endpoint = require("../models/WebhookEndpoint");
const Delivery = require("../models/WebhookDelivery");
const User = require("../models/User");
const permissions = require("./adminPermissions");
const notification = require("./notification");
const secrets = require("./secretCrypto");
const logger = require("./logger");
const AppError = require("./appError");
const validation = require("./validation");
const active = { _trash: { $exists: false } };
const reset = { failureCount: 0, pausedUntil: null, probeKey: null };
const off = { inboundAction: "off", inboundOwner: null, inboundEncrypted: "" };
const invalid = () => {
  throw new AppError(400, "errors.validation");
};

async function allowed(id, grant) {
  if (!id) return false;
  const user = await User.findOne({ _id: id, active: true, status: "active", archivedAt: null, ...active })
    .select("role permissions")
    .lean();
  return permissions.can(user, grant);
}
async function notify(owner, endpoint, key, dedupeKey) {
  return notification.create({
    userId: owner,
    category: "system",
    type: "info",
    titleKey: "frontend.webhooks.notice_title",
    messageKey: "frontend.webhooks." + key,
    params: { name: endpoint.name, count: endpoint.failureCount },
    dedupeKey,
    skipEmail: true
  });
}

// Count only final outcomes. A late completion cannot close a different probe or reset a new policy.
async function record(endpoint, delivery, failed) {
  const policy = endpoint.automation;
  if (!policy?.alertAfter && !policy?.pauseAfter) return false;
  const guard = {
    _id: endpoint._id,
    ...active,
    enabled: true,
    policyId: endpoint.policyId,
    ...(delivery.probeKey ? { probeKey: delivery.probeKey } : { pausedUntil: null })
  };
  const count = { $add: [{ $ifNull: ["$failureCount", 0] }, 1] };
  const changes = failed
    ? {
        failureCount: count,
        ...(policy.pauseAfter
          ? {
              pausedUntil: {
                $cond: [{ $gte: [count, policy.pauseAfter] }, new Date(Date.now() + policy.probeMinutes * 60000), null]
              }
            }
          : {}),
        probeKey: null
      }
    : reset;
  const updated = await Endpoint.findOneAndUpdate(guard, [{ $set: changes }], {
    updatePipeline: true,
    returnDocument: "after",
    timestamps: false
  }).lean();
  if (!updated) return false;
  const alert = failed && updated.failureCount === policy.alertAfter;
  const restored = !failed && delivery.probeKey && policy.alertAfter;
  if ((alert || restored) && (await allowed(updated.createdBy, "webhooks.read")))
    await notify(updated.createdBy, updated, alert ? "failure_note" : "restored_note", "webhook:" + delivery._id);
  return true;
}
async function probe(makeDelivery) {
  const now = new Date();
  const due = await Endpoint.find({ ...active, enabled: true, pausedUntil: { $lte: now, $type: "date" } })
    .sort({ pausedUntil: 1 })
    .limit(10)
    .lean();
  for (const item of due) {
    if (!item.automation?.pauseAfter) continue;
    const key = crypto.randomUUID();
    const claimed = await Endpoint.findOneAndUpdate(
      { _id: item._id, ...active, enabled: true, pausedUntil: item.pausedUntil, policyId: item.policyId },
      { $set: { probeKey: key, pausedUntil: new Date(Date.now() + item.automation.probeMinutes * 60000) } },
      { returnDocument: "after", timestamps: false }
    ).lean();
    if (claimed)
      await makeDelivery(
        claimed,
        { _id: key, name: "webhook.test", createdAt: now, source: "recovery", payload: { probe: true } },
        "probe:" + key,
        { probeKey: key }
      );
  }
}
async function configure(id, action, actor) {
  if (!["off", "notify", "forward"].includes(action)) invalid();
  const secret = action === "off" ? null : crypto.randomBytes(32).toString("hex");
  const values = secret
    ? { inboundAction: action, inboundOwner: actor, inboundEncrypted: secrets.encrypt(secret) }
    : off;
  const result = await Endpoint.updateOne({ _id: id, ...active }, { $set: values });
  if (!result.matchedCount) throw new AppError(404, "errors.not_found");
  return { action, secret };
}
async function receive(req, makeDelivery) {
  const id = validation.objectId(req.params.id);
  const stamp = req.get("X-Webhook-Timestamp");
  const signature = req.get("X-Webhook-Signature");
  const denied = () => {
    throw new AppError(403, "errors.forbidden");
  };
  if (
    !Buffer.isBuffer(req.rawBody) ||
    req.rawBody.length > 8192 ||
    !/^\d{10}$/.test(stamp) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 300 ||
    !/^sha256=[0-9a-f]{64}$/.test(signature)
  )
    denied();
  const item = await Endpoint.findOne({
    _id: id,
    enabled: true,
    ...active,
    inboundAction: { $in: ["forward", "notify"] }
  })
    .select("+inboundEncrypted +inboundOwner")
    .lean();
  if (!item?.inboundEncrypted) denied();
  const expected = crypto
    .createHmac("sha256", secrets.decrypt(item.inboundEncrypted))
    .update(stamp + ".")
    .update(req.rawBody)
    .digest();
  if (
    !crypto.timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")) ||
    !(await allowed(item.inboundOwner, "webhooks.write"))
  )
    denied();
  const body = req.body;
  if (
    typeof body?.id !== "string" ||
    !/^[A-Za-z0-9._-]{1,80}$/.test(body.id) ||
    !body.data ||
    Array.isArray(body.data) ||
    typeof body.data !== "object" ||
    Object.keys(body).some(k => !["id", "data"].includes(k))
  )
    invalid();
  // The signed ID, not a sender-controlled routing field, determines idempotency.
  const dedupeKey = "incoming:" + id + ":" + body.id;
  if (item.inboundAction === "notify") {
    if (body.data.type === "telegram.stock.v1") {
      if (
        !(await allowed(item.inboundOwner, "commerce.write")) ||
        !(await allowed(item.inboundOwner, "telegram.store.manage")) ||
        !(await allowed(item.inboundOwner, "telegram.write"))
      )
        denied();
      return require("./telegramBot/inventory").receive(item, body);
    }
    await notify(item.inboundOwner, item, "incoming_note", dedupeKey);
  } else {
    if (item.pausedUntil) throw new AppError(409, "errors.validation");
    const delivery = await makeDelivery(
      item,
      {
        _id: body.id,
        name: "webhook.inbound",
        source: "external",
        createdAt: new Date(),
        payload: logger.clean(body.data)
      },
      dedupeKey,
      { filter: true }
    );
    if (!delivery) return { accepted: true, filtered: true };
  }
  return { accepted: true };
}
async function trends(input = "7") {
  if (!["7", "30"].includes(input)) invalid();
  const days = Number(input),
    day = 86400000,
    offset = 7 * 3600000,
    now = Date.now();
  const start = Math.floor((now + offset) / day) * day - offset - (days - 1) * day;
  const groups = await Delivery.aggregate([
    { $match: { createdAt: { $gte: new Date(start), $lte: new Date(now) }, status: { $in: ["delivered", "failed"] } } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "+07:00" } },
        total: { $sum: 1 },
        delivered: { $sum: { $cond: [{ $eq: ["$status", "delivered"] }, 1, 0] } },
        latency: { $avg: { $cond: [{ $gt: ["$attempts", 0] }, "$durationMs", null] } }
      }
    }
  ]).option({ maxTimeMS: 5000 });
  const map = new Map(groups.map(row => [row._id, row]));
  return {
    days: Array.from({ length: days }, (_, i) => {
      const date = new Date(start + offset + i * day).toISOString().slice(0, 10);
      const row = map.get(date);
      return {
        date,
        total: row?.total || 0,
        delivered: row?.delivered || 0,
        latency: row?.latency == null ? null : Math.round(row.latency)
      };
    })
  };
}
module.exports = { off, reset, record, probe, configure, receive, trends };
