"use strict";
const { Consent, Message } = require("../../models/Facebook");
const { z, hash, wrap, unwrap, day, check } = require("../zaloBot/common");
const { numeric } = require("./config");
const { has } = require("./agentPolicy");
const graph = require("./pageGraph");
const history = require("./pageHistory");
const inbox = require("./inbox");
const media = require("./media");

const cursor = z.string().min(1).max(16384).optional();
const filters = ["all", "unanswered", "unread", "metaUnknown", "human", "uncertain"];
const query = z.strictObject({
  filter: z.enum(filters).default("all"),
  cursor,
  limit: z.number().int().min(1).max(50).default(10)
});
const syncInput = z.strictObject({ cursor, limit: history.input.shape.limit });

function paging(client, purpose, cursor) {
  check(has(client, "pageInbox") && client.grant?.issuedAt, "unavailable", 403);
  const scope = hash("pageInbox", purpose, inbox.scope(client), client.binding, client.grant.issuedAt);
  let position;
  if (cursor) {
    try {
      position = unwrap(cursor);
    } catch {
      check(false, "invalid", 400);
    }
    check(position?.scope === scope && position.expires > Date.now(), "stale");
  }
  return { position, next: data => wrap({ scope, expires: Date.now() + 300000, ...data }) };
}

// A customer's read receipt refers to the Page's outbound messages. It says
// nothing about whether an operator has opened the inbound message.
async function list(client, params) {
  const { filter, cursor, limit } = query.parse(params);
  const { position, next } = paging(client, "list-" + filter, cursor);
  const before = position && new Date(position.at);
  const match = {
    ...inbox.live(client),
    enabled: true,
    latest: { $exists: true },
    lastAt: { $gt: new Date(Date.now() - day) },
    ...(before && { $or: [{ lastAt: { $lt: before } }, { lastAt: before, _id: { $lt: position.id } }] })
  };
  const flags = {
    unanswered: { $not: [{ $or: [{ $eq: ["$row.state", "sent"] }, { $gte: ["$answeredThrough", "$row.sentAt"] }] }] },
    unread: { $ne: [{ $ifNull: ["$pageSeen", null] }, "$latest"] },
    uncertain: {
      $or: [
        { $eq: ["$row.state", "unknown"] },
        { $and: [{ $eq: ["$row.state", "sending"] }, { $lt: ["$row.claimedAt", new Date(Date.now() - 30000)] }] }
      ]
    },
    metaRead: { $cond: [{ $eq: ["$pageReadRef", "$latest"] }, "$pageRead", "unknown"] }
  };
  const rows = await Consent.aggregate([
    { $match: match },
    { $sort: { lastAt: -1, _id: -1 } },
    {
      $lookup: {
        from: Message.collection.name,
        localField: "latest",
        foreignField: "messageRef",
        as: "row",
        pipeline: [
          { $match: { ...inbox.live(client), mode: "page", removed: { $ne: true } } },
          {
            $project: {
              sentAt: 1,
              state: 1,
              contact: 1,
              since: 1,
              acknowledged: 1,
              recovered: 1,
              claimedAt: 1,
              deadline: 1,
              requestId: 1,
              deliveredAt: 1,
              readAt: 1,
              providerAt: 1
            }
          }
        ]
      }
    },
    { $unwind: "$row" },
    { $match: { $expr: { $and: [{ $eq: ["$row.contact", "$_id"] }, { $eq: ["$row.since", "$since"] }] } } },
    { $set: flags },
    ...(filter === "all" ? [] : [{ $match: filter === "metaUnknown" ? { metaRead: "unknown" } : { [filter]: true } }]),
    { $limit: limit + 1 }
  ]).option({ maxTimeMS: 2500 });
  const page = rows.slice(0, limit);
  const conversations = page.map(c => {
    const r = c.row;
    return {
      conversationRef: c.conversationRef,
      latestMessageRef: c.latest,
      updatedAt: c.lastAt.toISOString(),
      unanswered: c.unanswered,
      unread: c.unread,
      metaRead: c.metaRead || "unknown",
      human: !!c.human,
      acknowledged: !!r.acknowledged,
      recovered: !!r.recovered,
      state: c.uncertain ? "unknown" : r.state === "queued" && r.deadline <= new Date() ? "expired" : r.state || null,
      uncertain: c.uncertain,
      ...(client.facebookReply && r.requestId && { requestId: r.requestId }),
      ...(has(client, "events") &&
        r.state === "sent" && {
          delivered: !!r.deliveredAt || +c.deliveredThrough >= +r.providerAt,
          readByCustomer: !!r.readAt || +c.readThrough >= +r.providerAt
        }),
      lastSyncedAt: c.pageSyncedAt?.toISOString() || null,
      partial: !!c.pagePartial,
      unverifiedOutbound: +c.pageOutgoingAt >= +r.sentAt && c.unanswered
    };
  });
  const last = page.at(-1);
  return { conversations, nextCursor: rows.length > limit ? next({ at: last.lastAt, id: last._id }) : null };
}

async function seen(client, ref, messageRef) {
  const chat = await inbox.history(client, ref);
  const r = await Consent.updateOne(
    { ...inbox.live(client), _id: chat._id, enabled: true, latest: messageRef },
    { $set: { pageSeen: messageRef } }
  );
  check(r.matchedCount, "stale");
}

function attachments(entry) {
  const files = entry.attachments?.data;
  if (!Array.isArray(files)) return [];
  return media.extract(
    files.map(f => ({
      type: f?.image_data ? "image" : f?.video_data ? "video" : f?.audio_data ? "audio" : "file",
      payload: { url: f?.image_data?.url || f?.video_data?.url || f?.audio_data?.url || f?.file_url }
    }))
  );
}

async function reconcile(cfg, client, get, thread, limit, guard) {
  const participants = thread?.participants?.data;
  check(
    history.graphId(thread?.id) &&
      Array.isArray(participants) &&
      participants.length === 2 &&
      participants.some(p => p?.id === cfg.account),
    "apiPageError",
    502
  );
  const peer = participants.find(p => p?.id !== cfg.account)?.id;
  check(numeric(peer), "apiPageError", 502);
  const contact = inbox.contactId(client, peer, "page");
  const chat = await Consent.findOne({ ...inbox.live(client), _id: contact }).lean();
  if (chat && !chat.enabled) return { skipped: true };
  const floor = Math.max(+client.grant.issuedAt, +chat?.since + 1 || 0, Date.now() - day);
  const visited = new Set(),
    seen = new Set(),
    records = [];
  let after,
    partial = false,
    ceiling = Date.now() + 30000;
  pages: do {
    const batch = await get(
      thread.id + "/messages",
      { fields: history.fields, limit: Math.min(50, limit - records.length) },
      after
    );
    check(Array.isArray(batch.data), "apiPageError", 502);
    for (const item of batch.data) {
      check(history.graphId(item?.id), "apiPageError", 502);
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      if (history.timestamp(item.created_time) < floor) break pages;
      const entry = await history.detail(get, item);
      if (!entry) {
        partial = true;
        break pages;
      }
      const timestamp = history.timestamp(entry.created_time);
      check(Number.isFinite(timestamp) && timestamp <= ceiling, "apiPageError", 502);
      if (timestamp < floor) break pages;
      ceiling = timestamp;
      const message = history.shape(entry, peer, cfg.account, true);
      if (
        entry.from?.id === peer &&
        typeof entry.message === "string" &&
        /^\/ai (on|off)$/i.test(entry.message.trim())
      ) {
        if (/off$/i.test(entry.message.trim()) && (await guard())) {
          await inbox.ingest(cfg, client, { peer, timestamp, mid: entry.id, mode: "page", text: "/ai off" });
          return { skipped: true };
        }
        break pages;
      }
      if (!message) continue;
      records.push({ entry, timestamp, message });
      if (records.length >= limit) break pages;
    }
    after = graph.nextPage(batch, visited);
  } while (after);
  check(await guard(), "stale");
  let recovered = 0,
    outgoing = 0,
    latest;
  for (const { entry, timestamp, message } of records.reverse()) {
    if (message.direction === "outbound") {
      outgoing = timestamp;
      continue;
    }
    const files = client.facebookAttachments ? attachments(entry) : [];
    const ref = await inbox.ingest(cfg, client, {
      peer,
      mid: entry.id,
      timestamp,
      text: entry.message || "",
      mode: "page",
      recovered: true,
      attachments: files
    });
    if (ref) recovered++;
    latest = { source: inbox.sourceKey(cfg, peer, "page", entry.id), read: message.readTag ? "read" : "unknown" };
  }
  if (!latest && !chat) return { skipped: true };
  const row =
    latest &&
    (await Message.findOne({ ...inbox.live(client), contact, source: latest.source })
      .select("messageRef")
      .lean());
  const where = { ...inbox.live(client), _id: contact, enabled: true, ...(chat && { since: chat.since }) };
  check(await guard(), "stale");
  await Consent.updateOne(where, {
    $set: { pageSyncedAt: new Date(), pagePartial: partial },
    ...(outgoing && { $max: { pageOutgoingAt: new Date(outgoing) } })
  });
  if (row)
    await Consent.updateOne(
      { ...where, latest: row.messageRef },
      { $set: { pageRead: latest.read, pageReadRef: row.messageRef } }
    );
  return { recovered, partial };
}

// An explicit refresh processes one bounded page of threads. Resume with the
// opaque cursor. Never follow provider URLs or use an arbitrary PSID from MCP.
async function sync(cfg, client, params, guard) {
  check(cfg.channel === "page" && has(client, "pageHistory"), "unavailable", 403);
  const { cursor, limit } = syncInput.parse(params);
  const { position, next } = paging(client, "sync", cursor);
  const get = graph.reader(cfg, guard);
  const result = await get(
    cfg.account + "/conversations",
    { fields: "id,participants,updated_time", platform: "messenger", limit: 5 },
    position?.after
  );
  check(Array.isArray(result.data), "apiPageError", 502);
  let recovered = 0,
    skipped = 0,
    incomplete = 0,
    scanned = 0;
  for (const thread of result.data) {
    scanned++;
    try {
      const r = await reconcile(cfg, client, get, thread, limit, guard);
      recovered += r.recovered || 0;
      if (r.skipped) skipped++;
      if (r.partial) incomplete++;
    } catch (error) {
      if (error.statusCode < 500) throw error;
      incomplete++;
    }
  }
  check(await guard(), "stale");
  const after = graph.nextPage(result, new Set(position ? [position.after] : []));
  return {
    scanned,
    recovered,
    skipped,
    incomplete,
    partial: incomplete > 0,
    effectiveLimit: limit,
    nextCursor: after ? next({ after }) : null
  };
}

module.exports = { list, query, sync, syncInput, seen };
