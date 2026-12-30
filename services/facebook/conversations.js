"use strict";
const { z } = require("zod");
const { Types } = require("mongoose");
const { Message, Consent } = require("../../models/Facebook");
const { kind, binding, numeric, allowedPeer } = require("./config");
const { live, contactId } = require("./inbox");
const { dispatch } = require("./mailbox");
const accounts = require("./accounts");
const { safeIncoming } = require("../mcp/chatText");

// Count only unacknowledged texts whose consent still matches. Never read the encrypted body or recipient.
function pending(client) {
  return Message.aggregate([
    { $match: { ...live(client), acknowledged: false, group: { $ne: true }, removed: { $ne: true } } },
    {
      $group: {
        _id: { contact: "$contact", since: "$since" },
        latest: { $max: "$_id" },
        lastMessageAt: { $max: "$sentAt" },
        messages: { $sum: 1 },
        withoutReply: { $sum: { $cond: ["$requestId", 0, 1] } }
      }
    },
    { $lookup: { from: Consent.collection.name, localField: "_id.contact", foreignField: "_id", as: "consent" } },
    { $unwind: "$consent" },
    {
      $match: {
        "consent.enabled": true,
        "consent.expires": { $gt: new Date() },
        $expr: { $eq: ["$consent.since", "$_id.since"] }
      }
    }
  ]).option({ maxTimeMS: 1800, allowDiskUse: false });
}

async function conversations(client, { cursor, limit }) {
  const query = pending(client);
  if (cursor) query.match({ latest: { $lt: new Types.ObjectId(cursor) } });
  const rows = await query.sort({ latest: -1 }).limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    channel: kind(client.facebookChannel),
    conversations: page.map(row => ({
      conversationRef: row._id.contact.slice(0, 24),
      lastMessageAt: row.lastMessageAt.toISOString(),
      messages: row.messages,
      withoutReply: row.withoutReply
    })),
    nextCursor: rows.length > limit ? String(page.at(-1).latest) : null
  };
}
async function summary(client) {
  const [counts] = await pending(client).group({
    _id: null,
    conversations: { $sum: 1 },
    messages: { $sum: "$messages" },
    withoutReply: { $sum: "$withoutReply" }
  });
  return {
    channel: kind(client.facebookChannel),
    conversations: counts?.conversations || 0,
    messages: counts?.messages || 0,
    withoutReply: counts?.withoutReply || 0,
    canSend: client.facebookReply === true,
    canAcknowledge: client.facebookAck === true
  };
}

const metadata = z
  .array(
    z.strictObject({
      thread: z.string().refine(numeric),
      name: z.string().max(320),
      isGroup: z.boolean(),
      allowed: z.boolean()
    })
  )
  .max(50);

// Only this separately approved read returns recent conversation titles.
// Never forward caller-selected operations, raw provider IDs, participant lists, or text.
async function recent(client, { search, limit }, admit) {
  const slot = client.facebookChannel;
  const row = await accounts.read();
  const cfg = accounts.resolve(row, slot);
  if (
    !client.facebookRecent ||
    !cfg?.session ||
    cfg.owner !== String(client.owner) ||
    !client.binding ||
    binding(client, cfg) !== client.binding ||
    !(await admit())
  )
    throw Error("unavailable");
  const result = await dispatch(
    row,
    { slot, name: "conversations", values: {}, confirmed: false },
    {
      authorize: async () => binding(client, await accounts.get(slot)) === client.binding
    }
  );
  const chats = metadata.parse(JSON.parse(result.output));
  const mode = cfg.session.e2ee ? "e2ee" : "standard";
  const conversations = [];
  for (const { thread, name, isGroup, allowed } of chats) {
    if (!allowed || (!isGroup && !allowedPeer(cfg.session, thread, cfg.account))) continue;
    const title = name === thread ? "" : safeIncoming(name) || "";
    if (search && !title.toLowerCase().includes(search.toLowerCase())) continue;
    conversations.push({
      conversationRef: contactId(client, thread, isGroup ? "group" : mode).slice(0, 24),
      name: title,
      isGroup
    });
    if (conversations.length === limit) break;
  }
  return { channel: "personal", conversations };
}
module.exports = { conversations, summary, recent };
