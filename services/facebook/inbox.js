"use strict";
const { createHmac } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const { Consent, Message } = require("../../models/Facebook");
const { id, wrap, unwrap, day } = require("../zaloBot/common");
const { safeIncoming } = require("../mcp/chatText");
const { facebook: waiters } = require("../zaloBot/waiters");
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
async function ingest(cfg, client, { peer, mid, text, timestamp, mode, attachments }) {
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
  const items = mode === "page" && client.facebookAttachments && attachments?.length ? attachments : null;
  if (!clean && (command || !items)) return;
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
    body: wrap(items ? { text: clean || "", items } : clean),
    ...(items && { attachmentRefs: items.map(item => item.attachmentRef) }),
    target: wrap({ peer, mid, mode }),
    acknowledged: false
  };
  try {
    await Message.create(row);
  } catch (error) {
    if (error.code === 11000) return;
    throw error;
  }
  if (!(await consented(row))) return Message.deleteOne({ source });
  // Resolve the wake-up address after insertion so a concurrent claim cannot miss the event.
  const waiting = await Client.findOne({ _id: client._id, generation: client.generation })
    .select("_id facebookPrivateWait")
    .lean();
  waiters.notify(waiting?.facebookPrivateWait);
}
function live(client) {
  return { ...scope(client), expires: { $gt: new Date() } };
}
function contents(row, client) {
  const body = unwrap(row.body);
  if (typeof body === "string") return { text: body };
  const attachments = body.items.map(({ attachmentRef, type }) => ({ attachmentRef, type }));
  return { text: body.text, ...(client.facebookAttachments && { attachments }) };
}
async function attachment(client, attachmentRef) {
  if (!client.facebookAttachments || kind(client.facebookChannel) !== "page") throw Error("unavailable");
  const row = await Message.findOne({
    ...live(client),
    mode: "page",
    acknowledged: false,
    attachmentRefs: attachmentRef
  }).lean();
  if (!row || !(await consented(row))) throw Error("unavailable");
  const item = unwrap(row.body).items.find(a => a.attachmentRef === attachmentRef);
  if (!item) throw Error("unavailable");
  return item;
}
async function readPage(client, cursor, limit, { referencesOnly, signal, conversationRef } = {}) {
  const query = Message.find({
    ...live(client),
    acknowledged: false,
    ...(conversationRef && { contact: { $gte: conversationRef, $lt: conversationRef + "g" } }),
    ...(cursor && { _id: { $gt: cursor } })
  });
  if (referencesOnly) query.setOptions({ signal }).select("_id contact since messageRef sentAt");
  const rows = await query
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  if (!rows.length) return { messages: [], more: false };
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const consent = await Consent.find({
    _id: { $in: page.map(r => r.contact) },
    enabled: true,
    expires: { $gt: new Date() }
  })
    .setOptions(signal ? { signal } : {})
    .lean();
  const active = new Map(consent.map(c => [c._id, +c.since]));
  return {
    messages: page.filter(r => active.get(r.contact) === +r.since),
    last: page.at(-1)?._id,
    more
  };
}
function events(client, cursor, signal) {
  if (cursor !== undefined && !/^[a-f0-9]{24}$/.test(cursor)) throw Error("invalid_cursor");
  return async () => {
    const { messages, last, more } = await readPage(client, cursor, 10, { referencesOnly: true, signal });
    return {
      events: messages.map(r => ({
        messageRef: r.messageRef,
        conversationRef: r.contact.slice(0, 24),
        sentAt: r.sentAt.toISOString()
      })),
      nextCursor: last ? String(last) : (cursor ?? null),
      hasMore: more
    };
  };
}
async function list(client, { cursor, limit, conversationRef }) {
  const { messages: rows, last, more } = await readPage(client, cursor, limit, { conversationRef });
  const messages = rows.map(r => ({
    messageRef: r.messageRef,
    conversationRef: r.contact.slice(0, 24),
    ...contents(r, client),
    sentAt: r.sentAt.toISOString(),
    expiresAt: r.expires.toISOString(),
    replied: !!r.requestId
  }));
  return { channel: kind(client.facebookChannel), messages, nextCursor: more ? String(last) : null };
}
async function ack(client, refs) {
  const filter = { ...live(client), messageRef: { $in: refs } };
  await Message.updateMany(filter, { $set: { acknowledged: true }, $unset: { body: 1, attachmentRefs: 1, wakeAt: 1 } });
  return { acknowledged: await Message.distinct("messageRef", { ...filter, acknowledged: true }) };
}
module.exports = { contactId, active, scope, live, ingest, consented, attachment, list, events, ack, cancel };
