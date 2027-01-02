"use strict";
const { Consent, Message } = require("../../models/Facebook");
const { numeric } = require("./config");
const { day, wrap } = require("../zaloBot/common");
const { has, meter } = require("./agentPolicy");
const inbox = require("./inbox");
const { recordOutcome } = require("./delivery");
const pageInboxApp = "26390203743090";
const validMid = mid => typeof mid === "string" && mid.length > 0 && mid.length <= 256;
const app = value => (typeof value === "string" || Number.isSafeInteger(value) ? String(value) : "");

// Only called for the matching Page entry after the raw payload signature check.
function parse(item, account) {
  const from = item?.sender?.id,
    to = item?.recipient?.id;
  const timestamp = item?.timestamp;
  if (!Number.isSafeInteger(timestamp) || from === to) return;
  const message = item.message;
  if (from === account && numeric(to) && message?.is_echo === true && validMid(message.mid)) {
    const requestId = /^qit\.([a-f0-9]{64})$/.exec(message.metadata)?.[1];
    return { kind: "echo", peer: to, mid: message.mid, timestamp, appId: app(message.app_id), requestId };
  }
  if (to !== account || !numeric(from)) return;
  const peer = from;
  const edit = item.message_edit;
  if (
    edit &&
    validMid(edit.mid) &&
    typeof edit.text === "string" &&
    Number.isSafeInteger(edit.num_edit) &&
    edit.num_edit > 0
  )
    return { kind: "edit", mode: "page", peer, mid: edit.mid, text: edit.text, timestamp, editNumber: edit.num_edit };
  if (item.read || item.delivery) {
    const { watermark, mids } = item.read || item.delivery;
    if (!Number.isSafeInteger(watermark) || watermark <= 0 || watermark > timestamp + 30000) return;
    return {
      kind: item.read ? "readThrough" : "deliveredThrough",
      peer,
      timestamp,
      watermark,
      mids: Array.isArray(mids) ? mids.filter(validMid) : []
    };
  }
  const pass = item.pass_thread_control,
    take = item.take_thread_control;
  if (pass || take)
    return {
      kind: "control",
      peer,
      timestamp,
      next: app(pass?.new_owner_app_id),
      previous: app(take?.previous_owner_app_id)
    };
}

async function apply(cfg, client, data) {
  if (!["echo", "control", "standby", "readThrough", "deliveredThrough"].includes(data.kind))
    return inbox.ingest(cfg, client, data);
  const now = Date.now(),
    { kind, peer, timestamp } = data;
  if (timestamp < +client.grant.issuedAt || timestamp <= now - day || timestamp > now + 30000) return;
  const at = new Date(timestamp),
    contact = inbox.contactId(client, peer, "page");
  const where = { ...inbox.live(client), _id: contact, enabled: true, since: { $lt: at } };
  const chat = await Consent.findOne(where).lean();
  if (!chat) return;
  const rows = { ...inbox.live(client), contact, since: chat.since, mode: "page" };
  const history = has(client, "pageHistory");
  if (kind === "readThrough" || kind === "deliveredThrough") {
    if (!has(client, "events") && !history) return;
    const time = new Date(data.watermark);
    if (time <= chat.since || time > new Date(now + 30000)) return;
    await Consent.updateOne(where, { $max: { [kind]: time } });
    if (kind === "deliveredThrough" && data.mids.length) {
      const keys = data.mids.map(mid => inbox.sourceKey(cfg, peer, "page", mid));
      await Message.updateMany({ ...rows, replySource: { $in: keys }, state: "sent" }, { $min: { deliveredAt: at } });
    }
    return;
  }
  if (kind === "echo") {
    const replySource = inbox.sourceKey(cfg, peer, "page", data.mid);
    // A provider echo can beat the HTTP response or arrive after the send timed out.
    if (cfg.appId && data.appId === cfg.appId && data.requestId) {
      const matched = await Message.findOneAndUpdate(
        { ...rows, requestId: data.requestId, state: { $in: ["sending", "unknown"] }, sentAt: { $lte: at } },
        {
          $set: {
            state: "sent",
            providerAt: at,
            replyAt: at,
            replySource,
            replyTarget: wrap({ peer, mid: data.mid, mode: "page" })
          },
          $unset: { reply: 1, target: 1, assetRef: 1, assetUntil: 1 }
        },
        { returnDocument: "after" }
      ).lean();
      if (matched) return recordOutcome(cfg, matched, "sent", at);
      // Graph may confirm the send before the HTTP response has arrived.
      // Use the provider's timestamp when comparing delivery and read receipts.
      await Message.updateOne(
        { ...rows, requestId: data.requestId, state: "sent", replySource, sentAt: { $lte: at } },
        { $min: { providerAt: at } }
      );
      return;
    }
    if (!history && !has(client, "handoff")) return;
    if (await Message.exists({ ...rows, replySource })) return;
    // A greeting, another app or an unidentified echo is not proof of a human answer.
    if (data.appId !== pageInboxApp) return;
  } else {
    if (!history) return;
    if (kind === "control" && cfg.appId && (data.next === cfg.appId || (!data.next && data.previous !== cfg.appId)))
      return;
  }
  const key = kind === "echo" ? "pageStaffAt" : "pageControlAt";
  const changed = await Consent.updateOne(
    {
      ...where,
      since: chat.since,
      latest: chat.latest,
      lastAt: { $lte: at },
      $or: [{ [key]: { $lt: at } }, { [key]: { $exists: false } }]
    },
    {
      $set: { human: true, [key]: at },
      $inc: { epoch: 1 },
      ...(kind === "echo" && { $max: { answeredThrough: at, pageOutgoingAt: at } })
    }
  );
  if (!changed.modifiedCount) return;
  await inbox.cancelPending(client, contact);
  await meter(cfg, "handoffs");
}

module.exports = { parse, apply };
