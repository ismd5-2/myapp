"use strict";
const { createHmac } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const { Consent, Message } = require("../../models/Facebook");
const { id, wrap, unwrap, day } = require("../zaloBot/common");
const { safeIncoming } = require("../mcp/chatText");
const { tool, hash, numeric, allowedPeer, binding, kind } = require("./config");
const scope = client => ({ client: client._id, generation: client.generation, channel: client.facebookChannel });

async function active(access, cfg) {
  const client = await Client.findOne({
    owner: cfg.owner,
    tool,
    facebookChannel: cfg.slot || cfg.channel,
    paused: { $ne: true },
    "grant.refreshUntil": { $gt: new Date() }
  })
    .select("+grant +binding")
    .lean();
  if (
    !client?.grant?.issuedAt ||
    binding(client, cfg) !== client.binding ||
    !(await access.current(client, client.grant.revision))
  )
    return null;
  const actor = await access.principal(client, client.grant);
  return actor?.until > Date.now() ? client : null;
}
async function cancel(filter) {
  await Promise.all([Message.deleteMany(filter), Consent.deleteMany(filter)]);
}
async function consentUpdate(context, contact, since, enabled) {
  // Delayed /ai on must never supersede a more recent /ai off.
  const bounds = enabled ? { $lt: since } : { $lte: since };
  try {
    await Consent.updateOne(
      { _id: contact, since: bounds },
      {
        $set: { ...context, since, enabled, expires: new Date(+since + 30 * day) }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  await Message.deleteMany({ contact, since: bounds });
}
async function consented(row) {
  return !!(await Consent.exists({ _id: row.contact, enabled: true, since: row.since, expires: { $gt: new Date() } }));
}
function contactId(client, peer, mode) {
  return createHmac("sha256", client.generation)
    .update(JSON.stringify([scope(client), peer, mode]))
    .digest("hex");
}
async function ingest(cfg, client, { peer, mid, text, timestamp, mode }) {
  const now = Date.now();
  if (
    !numeric(peer) ||
    peer === cfg.account ||
    (cfg.session && !allowedPeer(cfg.session, peer, cfg.account)) ||
    typeof mid !== "string" ||
    !mid ||
    mid.length > 256 ||
    typeof text !== "string" ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < +client.grant.issuedAt ||
    timestamp > now + 30000 ||
    timestamp <= now - day
  )
    return;
  const context = scope(client);
  const contact = contactId(client, peer, mode);
  const command = text.trim().toLowerCase();
  if (command === "/ai off" || command === "/ai on") {
    if (command === "/ai on" && timestamp < now - 300000) return;
    await consentUpdate(context, contact, new Date(timestamp), command === "/ai on");
    return;
  }
  const clean = safeIncoming(text);
  if (!clean) return;
  const consent = await Consent.findOne({
    _id: contact,
    enabled: true,
    since: { $lt: new Date(timestamp) },
    expires: { $gt: new Date() }
  }).lean();
  if (!consent) return;
  const source = hash(cfg.channel, cfg.account, peer, mode, mid);
  await Message.init();
  const row = {
    ...context,
    contact,
    mode,
    since: consent.since,
    source,
    messageRef: id(),
    ...(client.facebookNotify && { wakeAt: new Date(), attempts: 0 }),
    sentAt: new Date(timestamp),
    expires: new Date(Math.min(timestamp + day, +consent.expires)),
    body: wrap(clean),
    target: wrap({ peer, mid, mode }),
    acknowledged: false
  };
  try {
    await Message.create(row);
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  if (!(await consented(row))) await Message.deleteOne({ source });
}
function live(client) {
  return { ...scope(client), expires: { $gt: new Date() } };
}
async function list(client, { cursor, limit, conversationRef }) {
  const rows = await Message.find({
    ...live(client),
    acknowledged: false,
    ...(conversationRef && { contact: { $gte: conversationRef, $lt: conversationRef + "g" } }),
    ...(cursor && { _id: { $gt: cursor } })
  })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const consent = await Consent.find({
    _id: { $in: page.map(r => r.contact) },
    enabled: true,
    expires: { $gt: new Date() }
  }).lean();
  const active = new Map(consent.map(c => [c._id, +c.since]));
  const messages = page
    .filter(r => active.get(r.contact) === +r.since)
    .map(r => ({
      messageRef: r.messageRef,
      conversationRef: r.contact.slice(0, 24),
      text: unwrap(r.body),
      sentAt: r.sentAt.toISOString(),
      expiresAt: r.expires.toISOString(),
      replied: !!r.requestId
    }));
  return { channel: kind(client.facebookChannel), messages, nextCursor: more ? String(page.at(-1)._id) : null };
}
async function ack(client, refs) {
  const filter = { ...live(client), messageRef: { $in: refs } };
  await Message.updateMany(filter, { $set: { acknowledged: true }, $unset: { body: 1, wakeAt: 1 } });
  return { acknowledged: await Message.distinct("messageRef", { ...filter, acknowledged: true }) };
}
module.exports = { contactId, active, scope, live, ingest, consented, list, ack, cancel };
