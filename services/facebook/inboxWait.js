"use strict";
// Messenger's kind is the provider event (message, edit, reaction, ...).
// The chat dimension and the durable unacknowledged inbox are independent.
const { Types } = require("mongoose");
const { Message, Event, Consent, Preference } = require("../../models/Facebook");
const { wrap, unwrap, day } = require("../zaloBot/common");
const accounts = require("./accounts");
const inbox = require("./inbox");
const { binding, hash, kind } = require("./config");
const { has, settings } = require("./agentPolicy");

async function context(client) {
  const row = await accounts.read();
  const slot = client.facebookChannel;
  const cfg = accounts.resolve(row, slot);
  if (!cfg || binding(client, cfg) !== client.binding) return null;
  const saved = accounts.stored(row, slot);
  if (cfg.session && (!saved?.run || saved.state !== "online" || !(saved.until > new Date()))) return null;
  const policy = cfg.session && has(client, "groups") ? await settings(cfg, client) : null;
  const groups = policy ? policy.groupIds.map(peer => inbox.contactId(client, peer, "group")) : [];
  return { groups, stamp: hash(client.binding, saved?.run, saved?.lease, policy?.revision) };
}

function position(client, chatType, token) {
  const scope = hash("facebook-wait", inbox.scope(client), client.binding, chatType);
  const cursor = token ? unwrap(token) : { scope, expires: Infinity };
  if (cursor.scope !== scope || typeof cursor.expires !== "number") throw Error("invalid_cursor");
  for (const key of ["message", "event"])
    if (cursor[key] !== undefined && !/^[a-f0-9]{24}$/.test(cursor[key])) throw Error("invalid_cursor");
  return { cursor, token };
}

function audience(groups, chatType) {
  const privateChat = { group: { $ne: true } },
    group = { group: true, contact: { $in: groups } };
  if (chatType === "all") return { $or: [privateChat, group] };
  return chatType === "group" ? group : privateChat;
}

// Filter consent before pagination so a page of revoked rows cannot hide a live message.
// Only project references and times. No sealed message, target or media enters this pipeline.
function rows(client, groups, chatType, signal, { source = "message", cursor, probe = false, limit = 26 } = {}) {
  const history = source === "event";
  const where = {
    ...inbox.live(client),
    ...audience(groups, chatType),
    ...(history ? { kind: { $ne: "message" } } : { acknowledged: false, removed: { $ne: true } }),
    ...(cursor && { _id: { $gt: new Types.ObjectId(cursor) } })
  };
  const pipeline = [
    { $match: where },
    { $sort: probe ? { receivedAt: 1, _id: 1 } : { _id: 1 } },
    {
      $project: {
        contact: 1,
        messageRef: 1,
        since: 1,
        group: 1,
        receivedAt: 1,
        revision: 1,
        at: 1,
        kind: 1,
        ...(history && { detail: 1 })
      }
    },
    ...(history
      ? [
          {
            $lookup: {
              from: Message.collection.name,
              localField: "messageRef",
              foreignField: "messageRef",
              pipeline: [
                { $match: { ...inbox.live(client), ...audience(groups, chatType) } },
                { $project: { contact: 1, since: 1 } }
              ],
              as: "original"
            }
          },
          { $unwind: "$original" },
          { $match: { $expr: { $eq: ["$contact", "$original.contact"] } } },
          { $set: { since: "$original.since" } }
        ]
      : []),
    {
      $lookup: {
        from: Consent.collection.name,
        localField: "contact",
        foreignField: "_id",
        pipeline: [{ $match: { ...inbox.live(client), enabled: true } }, { $project: { since: 1, preference: 1 } }],
        as: "consent"
      }
    },
    { $unwind: "$consent" },
    { $match: { $expr: { $eq: ["$since", "$consent.since"] } } },
    {
      $lookup: {
        from: Preference.collection.name,
        localField: "consent.preference",
        foreignField: "_id",
        as: "preference"
      }
    },
    { $match: { "preference.off": { $ne: true } } },
    { $limit: limit },
    ...(probe ? [{ $project: { _id: 0, receivedAt: 1 } }] : [])
  ];
  return (history ? Event : Message).aggregate(pipeline).option({ signal, maxTimeMS: 1800 });
}

async function page(client, groups, chatType, { cursor, token }, signal) {
  const rich = has(client, "events");
  // Even rich consumers recover a committed Message if publishing Event failed.
  // Keep separate watermarks: ObjectIds from two collections are not interchangeable.
  const [pending, changes] = await Promise.all([
    rows(client, groups, chatType, signal, { cursor: cursor.message }),
    rich ? rows(client, groups, chatType, signal, { source: "event", cursor: cursor.event }) : []
  ]);
  const items = [...pending, ...changes].sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const next = { ...cursor, expires: Date.now() + day };
  const events = items.slice(0, 25).map(r => {
    const source = r.kind ? "event" : "message";
    next[source] = String(r._id);
    return {
      messageRef: r.messageRef,
      conversationRef: r.contact.slice(0, 24),
      chatType,
      kind: r.kind || "message",
      receivedAt: (r.receivedAt || r.at).toISOString(),
      ...(rich && { revision: r.revision || 1, occurredAt: (r.at || r.receivedAt).toISOString() }),
      ...(r.kind && { eventRef: String(r._id) }),
      ...(r.detail && { emoji: unwrap(r.detail).emoji })
    };
  });
  return { events, nextCursor: events.length || !token ? wrap(next) : token, hasMore: items.length > 25 };
}

function events(client, input, signal) {
  const all = input.kind === "all";
  const kinds = all ? ["private", "group"] : ["group"];
  const positions = kinds.map(type => position(client, type, all ? input[type + "Cursor"] : input.cursor));
  return async () => {
    const expiredKinds = kinds.filter((_, i) => positions[i].cursor.expires <= Date.now());
    if (expiredKinds.length) {
      const empty = { events: [], hasMore: false, reason: "cursor_expired" };
      if (!all) return { ...empty, nextCursor: input.cursor };
      return {
        ...empty,
        kind: "all",
        expiredKinds,
        nextCursors: { private: input.privateCursor ?? null, group: input.groupCursor ?? null },
        hasMoreByKind: { private: false, group: false }
      };
    }
    const current = await context(client);
    if (!current) throw Error("offline");
    const results = await Promise.all(kinds.map((type, i) => page(client, current.groups, type, positions[i], signal)));
    if (!all) return results[0];
    const [p, g] = results;
    return {
      kind: "all",
      events: [...p.events, ...g.events],
      nextCursors: { private: p.nextCursor, group: g.nextCursor },
      hasMore: p.hasMore || g.hasMore,
      hasMoreByKind: { private: p.hasMore, group: g.hasMore }
    };
  };
}

async function oldestAckable(client) {
  if (!client.facebookAck) return null;
  const current = await context(client);
  if (!current) return undefined;
  const [oldest] = await rows(client, current.groups, "all", undefined, { probe: true, limit: 1 });
  return oldest?.receivedAt ?? null;
}

async function status(client, chatType, signal) {
  const current = await context(client);
  if (!current) throw Error("offline");
  const [oldest] = await rows(client, current.groups, chatType, signal, { probe: true, limit: 1 });
  return {
    hasUnacknowledged: !!oldest,
    oldestReceivedAt: oldest?.receivedAt.toISOString() ?? null,
    serverTime: new Date().toISOString()
  };
}

// Recheck after audit and the final OAuth read. Reject the entire page without
// advancing either cursor if a contact, permission or managed lease changed.
async function allowed(client, initial, result, signal) {
  const current = await context(client);
  if (!current || current.stamp !== initial.stamp) return false;
  if (!result.events?.length) return true;
  const refs = [...new Set(result.events.map(r => r.messageRef))];
  const messages = await Message.find({ ...inbox.live(client), messageRef: { $in: refs } })
    .select("contact since messageRef group acknowledged removed revision")
    .setOptions({ signal })
    .lean();
  if (messages.length !== refs.length) return false;
  const consent = await Consent.find({
    ...inbox.live(client),
    enabled: true,
    _id: { $in: messages.map(r => r.contact) }
  })
    .select("since preference")
    .setOptions({ signal })
    .lean();
  const byContact = new Map(consent.map(c => [c._id, +c.since]));
  if (
    messages.some(
      m =>
        byContact.get(m.contact) !== +m.since ||
        (m.group && (!has(client, "groups") || !current.groups.includes(m.contact)))
    )
  )
    return false;
  if (await Preference.exists({ _id: { $in: consent.map(c => c.preference) }, off: true }).setOptions({ signal }))
    return false;
  return result.events.every(e => {
    const m = messages.find(row => row.messageRef === e.messageRef);
    if (!e.chatType) return true; // Legacy event history includes receipts for handled messages.
    return (
      (m.group ? "group" : "private") === e.chatType &&
      (e.kind !== "message" || (!m.acknowledged && !m.removed && (!e.revision || m.revision === e.revision)))
    );
  });
}
module.exports = {
  events,
  status,
  oldestAckable,
  allowed,
  context,
  isPage: client => kind(client.facebookChannel) === "page"
};
