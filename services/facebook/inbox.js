"use strict";
const { createHmac } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const { Consent, Message, Preference, Work, Event } = require("../../models/Facebook");
const { id, wrap, unwrap, day } = require("../zaloBot/common");
const { has, settings, classify, check, meter } = require("./agentPolicy");
const waiters = require("../zaloBot/waiters").facebook;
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
    .select("+grant +binding +facebookPrivateWait")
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

const live = client => ({ ...scope(client), expires: { $gt: new Date() } });
const mac = (key, ...args) => createHmac("sha256", key).update(JSON.stringify(args)).digest("hex");
const sourceKey = (cfg, peer, mode, mid) => hash(cfg.channel, cfg.account, peer, mode, mid);
async function cancel(filter) {
  await Promise.all([
    Message.deleteMany(filter),
    Consent.deleteMany(filter),
    Event.deleteMany(filter),
    Work.deleteMany({ ...filter, client: filter.client || { $exists: true } })
  ]);
}
async function consented(row) {
  return !!(await Consent.exists({ _id: row.contact, enabled: true, since: row.since, expires: { $gt: new Date() } }));
}
const visible = (client, groups = false) => ({
  ...live(client),
  ...(groups ? { group: true } : { group: { $ne: true } })
});
async function one(client, messageRef, allowAck = false) {
  const row = await Message.findOne({
    ...live(client),
    messageRef,
    removed: { $ne: true },
    ...(!allowAck && { acknowledged: false })
  }).lean();
  check(row && (!row.group || has(client, "groups")) && (await consented(row)));
  return row;
}
async function publish(client, row, kind, detail) {
  await Event.create({
    ...scope(client),
    kind,
    group: !!row.group,
    at: new Date(),
    expires: row.expires,
    source: row.source,
    contact: row.contact,
    messageRef: row.messageRef,
    revision: row.revision || 1,
    detail: detail ? wrap(detail) : undefined
  });
  // The legacy private listener also receives permitted group activity.
  const waiter = await Client.findOne({ _id: client._id, generation: client.generation })
    .select("_id facebookPrivateWait facebookAllWait facebookWait")
    .lean();
  waiters.notify(waiter?.facebookPrivateWait);
  waiters.notify(waiter?.facebookAllWait);
  if (row.group) waiters.notify(waiter?.facebookWait);
}
async function stop(filter) {
  await Promise.all([Message.deleteMany(filter), Event.deleteMany(filter), Work.deleteMany(filter)]);
}
// Keep an explicit opt-out across token rotation. No raw peer IDs are stored.
async function participation(cfg, client, peer, mode, contact, text, timestamp) {
  const context = scope(client),
    preference = mac(cfg.key, cfg.account, peer);
  const command = text.trim().toLowerCase(),
    on = command === "/ai on",
    off = command === "/ai off";
  const since = new Date(timestamp);
  if (on || off) {
    if (on && timestamp < Date.now() - 300000) return;
    // A redundant resume command must not clear active messages or outstanding drafts.
    if (
      on &&
      (await Consent.exists({ ...live(client), _id: contact, enabled: true })) &&
      !(await Preference.exists({ _id: preference, off: true }))
    )
      return;
    try {
      await Preference.updateOne(
        { _id: preference, since: on ? { $lt: since } : { $lte: since } },
        { $set: { since, off } },
        { upsert: true }
      );
    } catch (err) {
      if (err.code === 11000) return;
      throw err;
    }
    const ids = await Consent.distinct("_id", { ...context, preference });
    for (const key of new Set([...ids, contact])) {
      try {
        await Consent.updateOne(
          { _id: key, since: { $lte: since } },
          {
            $set: {
              ...context,
              preference,
              conversationRef: key.slice(0, 24),
              enabled: on,
              since,
              expires: new Date(timestamp + 30 * day)
            },
            $unset: { firstAt: 1, firstReplyAt: 1, lastAt: 1, latest: 1 },
            $inc: { epoch: 1 }
          },
          { upsert: true }
        );
      } catch (e) {
        if (e.code !== 11000) throw e;
        continue;
      }
      await stop({ ...context, contact: key });
    }
    return;
  }
  const opted = await Preference.findById(preference).lean();
  if (opted?.off || +opted?.since >= timestamp) return;
  const floor = Math.max(+client.grant.issuedAt - 1, +opted?.since || 0);
  let consent = await Consent.findById(contact).lean();
  if (consent?.enabled === false && !opted) return;
  if (!consent || +consent.expires <= Date.now() || (+consent.since < floor && opted)) {
    try {
      consent = await Consent.findOneAndUpdate(
        { _id: contact, ...(consent ? { since: consent.since } : { since: { $exists: false } }) },
        {
          $set: {
            ...context,
            preference,
            conversationRef: contact.slice(0, 24),
            enabled: true,
            since: new Date(floor),
            expires: new Date(Date.now() + 30 * day)
          },
          $unset: { firstAt: 1, firstReplyAt: 1, lastAt: 1, latest: 1 },
          $inc: { epoch: 1 }
        },
        { upsert: true, returnDocument: "after" }
      ).lean();
    } catch (e) {
      if (e.code !== 11000) throw e;
      consent = await Consent.findById(contact).lean();
    }
  }
  if (consent?.enabled && +consent.since < timestamp && +consent.expires > Date.now()) return consent;
}
async function takeOver(client, contact, human = true, fromEcho = false) {
  const criteria = { ...live(client), _id: contact, enabled: true };
  const changed = await Consent.updateOne(criteria, { $set: { human }, $inc: { epoch: 1 } });
  // Owner echoes may precede the first incoming message, or arrive after opt-out.
  if (fromEcho && !changed.matchedCount) return;
  check(changed.matchedCount);
  if (human) await cancelPending(client, contact);
}
async function cancelPending(client, contact) {
  await Promise.all([
    Message.updateMany(
      { ...scope(client), contact, state: "queued" },
      { $set: { state: "cancelled" }, $unset: { reply: 1 } }
    ),
    Work.deleteMany({ ...scope(client), contact, stage: "pending" })
  ]);
}
async function update(cfg, client, data, contact) {
  const { peer, mid, mode, kind, timestamp, emoji } = data;
  const source = sourceKey(cfg, peer, mode, mid),
    at = new Date(timestamp);
  const filter = { ...live(client), contact, removed: { $ne: true } };
  if (kind === "human") {
    if (
      has(client, "handoff") &&
      !(await Message.exists({ ...filter, replySource: source })) &&
      !(await Message.exists({ ...filter, state: "sending" }))
    )
      await takeOver(client, contact, true, true);
    return;
  }
  if (kind === "typing" || kind === "readThrough") {
    const value =
      kind === "typing"
        ? { $set: { typingUntil: new Date(data.typing ? Date.now() + 6000 : 0) } }
        : { $max: { readThrough: at } };
    await Consent.updateOne({ ...live(client), _id: contact }, value);
    return;
  }
  const receipt = ["delivered", "read", "played"].includes(kind);
  const row = await Message.findOne({
    ...filter,
    ...(receipt
      ? { replySource: source }
      : kind === "reaction"
        ? { $or: [{ source }, { replySource: source }] }
        : { source })
  }).lean();
  if (!row || !(await consented(row))) return;
  if (receipt) {
    const field = kind + "At";
    const r = await Message.updateOne({ _id: row._id, [field]: { $exists: false } }, { $set: { [field]: at } });
    if (!r.modifiedCount) return;
  } else if (kind === "edit" || kind === "unsend") {
    const revision = row.revision || 1;
    const clean = kind === "edit" && classify(data.text);
    const hide = !clean || row.acknowledged;
    const set = {
      revision: revision + 1,
      editedAt: at,
      ...(data.editNumber && { editNumber: data.editNumber }),
      ...(hide ? { removed: true, acknowledged: true } : { body: wrap(clean.text), intent: clean.intent })
    };
    const unset = {
      media: 1,
      attachments: 1,
      attachmentRefs: 1,
      reply: 1,
      ...(hide && { body: 1, wakeAt: 1, replyContent: 1 })
    };
    if (row.state === "queued") {
      if (hide) set.state = "cancelled";
      else Object.assign(unset, { state: 1, digest: 1, requestId: 1, deadline: 1 });
    }
    const r = await Message.updateOne(
      {
        _id: row._id,
        revision: row.revision,
        state: row.state ?? { $exists: false },
        ...(kind === "edit" && {
          $or: data.editNumber
            ? [{ editNumber: { $lt: data.editNumber } }, { editNumber: { $exists: false } }]
            : [{ editedAt: { $lt: at } }, { editedAt: { $exists: false } }]
        })
      },
      { $set: set, $unset: unset }
    );
    if (!r.modifiedCount) return;
    row.revision = set.revision;
    if (!hide) {
      await Consent.updateOne(
        { _id: contact, latest: row.messageRef },
        { $max: { lastAt: at }, ...(data.editNumber && { $unset: { pageSeen: 1, pageReadRef: 1 } }) }
      );
      if (clean.intent === "human" && has(client, "handoff")) await takeOver(client, contact);
    }
    await Work.deleteMany({ ...scope(client), messageRef: row.messageRef, stage: "pending" });
    if (!hide && client.facebookNotify)
      await Message.updateOne({ _id: row._id }, { $set: { wakeAt: new Date(), attempts: 0 } });
  }
  await publish(client, row, kind, kind === "reaction" ? { emoji } : undefined);
}
function contactId(client, peer, mode) {
  return createHmac("sha256", client.generation)
    .update(JSON.stringify([scope(client), peer, mode]))
    .digest("hex");
}
function contents(row, client) {
  const body = unwrap(row.body);
  if (typeof body === "string") return { text: body };
  const attachments = body.items.map(({ attachmentRef, type }) => ({ attachmentRef, type }));
  return { text: body.text, ...(client.facebookAttachments && { attachments }) };
}
async function attachment(client, attachmentRef, messageRef) {
  if (!client.facebookAttachments || kind(client.facebookChannel) !== "page") throw Error("unavailable");
  const row = await Message.findOne({
    ...live(client),
    mode: "page",
    acknowledged: false,
    ...(messageRef && { messageRef }),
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
    ...(!has(client, "groups") && { group: { $ne: true } }),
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
async function ingest(cfg, client, data) {
  const { peer, mid, text, timestamp, mode, kind = "message", group = false, sender, files, quote } = data;
  if (has(client, "posts")) return;
  const now = Date.now();
  if (
    !numeric(peer) ||
    peer === cfg.account ||
    (!group && cfg.session && !allowedPeer(cfg.session, peer, cfg.account)) ||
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
  const contact = contactId(client, peer, group ? "group" : mode);
  if (
    group &&
    (!cfg.session ||
      !has(client, "groups") ||
      !numeric(sender) ||
      sender === cfg.account ||
      !(await settings(cfg)).groupIds.includes(peer))
  )
    return;
  if (kind !== "message") return update(cfg, client, data, contact);
  if (group && (!data.addressed || /^\/ai (?:off|on)$/i.test(text.trim()))) return;
  const consent = await participation(cfg, client, peer, mode, contact, text, timestamp);
  if (!consent) return;
  const pageItems = mode === "page" && client.facebookAttachments && data.attachments?.length ? data.attachments : null;
  const media = has(client, "media") ? files || [] : [];
  const clean = text.trim()
    ? classify(text)
    : media.length || pageItems
      ? { text: "", intent: "attachment", language: "und" }
      : null;
  if (!clean) return;
  const source = sourceKey(cfg, peer, mode, mid);
  const row = {
    ...context,
    contact,
    mode,
    group,
    since: consent.since,
    source,
    messageRef: id(),
    revision: 1,
    ...(group && { authorRef: mac(client.generation, peer, sender).slice(0, 24) }),
    ...(quote && { quote: sourceKey(cfg, peer, mode, quote), quotePresent: true }),
    ...(media.length && {
      attachments: media.map(f => ({ attachmentRef: id(), type: f.type, bytes: f.bytes })),
      media: wrap(media)
    }),
    ...(data.recovered ? { recovered: true } : client.facebookNotify && { wakeAt: new Date(), attempts: 0 }),
    sentAt: new Date(timestamp),
    receivedAt: new Date(),
    expires: new Date(Math.min(timestamp + day, +consent.expires)),
    body: wrap(pageItems ? { text: clean.text, items: pageItems } : clean.text),
    ...(pageItems && { attachmentRefs: pageItems.map(a => a.attachmentRef) }),
    intent: clean.intent,
    language: clean.language,
    redactionReason: clean.redactionReason,
    target: wrap({ peer, mid, mode, ...(group && { group, sender }) }),
    acknowledged: false
  };
  await Message.init();
  try {
    await Message.create(row);
  } catch (e) {
    if (e.code === 11000) return;
    throw e;
  }
  if (!(await consented(row)) || (await Preference.exists({ _id: consent.preference, off: true }))) {
    await Message.deleteOne({ source });
    return;
  }
  await Consent.updateOne(
    {
      _id: contact,
      enabled: true,
      since: row.since,
      $or: [{ lastAt: { $lte: row.sentAt } }, { lastAt: { $exists: false } }]
    },
    {
      $min: { firstAt: row.sentAt },
      $set: {
        preference: consent.preference,
        conversationRef: contact.slice(0, 24),
        lastAt: row.sentAt,
        latest: row.messageRef,
        group
      }
    }
  );
  if (mode === "page" && has(client, "pageHistory")) {
    const current = await Consent.exists({
      ...context,
      _id: contact,
      latest: row.messageRef,
      enabled: true,
      since: row.since
    });
    if (current) {
      const prior = { ...context, contact, messageRef: { $ne: row.messageRef }, sentAt: { $lte: row.sentAt } };
      await Message.updateMany({ ...prior, state: "queued" }, { $set: { state: "cancelled" }, $unset: { reply: 1 } });
      await Work.deleteMany({
        ...context,
        contact,
        kind: "reply",
        stage: "pending",
        messageRef: { $ne: row.messageRef },
        created: { $lte: row.receivedAt }
      });
    }
  }
  if (!data.recovered) await publish(client, row, "message");
  await meter(cfg, "received");
  if (clean.intent === "human" && has(client, "handoff")) {
    await takeOver(client, contact);
    await meter(cfg, "handoffs");
  }
  return row.messageRef;
}

async function describe(client, row) {
  const result = {
    messageRef: row.messageRef,
    conversationRef: row.contact.slice(0, 24),
    ...contents(row, client),
    sentAt: row.sentAt.toISOString(),
    expiresAt: row.expires.toISOString(),
    replied: has(client, "pageHistory") ? row.state === "sent" : !!row.requestId,
    ...(has(client, "pageHistory") && { replyReserved: !!row.requestId, recovered: !!row.recovered })
  };
  if (!client.facebookFeatures?.length) return result;
  const quote =
    has(client, "context") &&
    row.quote &&
    (await Message.findOne({
      ...live(client),
      contact: row.contact,
      removed: { $ne: true },
      $or: [{ source: row.quote, acknowledged: false }, { replySource: row.quote }]
    }).lean());
  return {
    ...result,
    transport: row.mode,
    kind: row.group ? "group" : "private",
    revision: row.revision || 1,
    authorRef: row.authorRef,
    quoteAvailable: !!quote,
    quotedMessageRef: quote?.messageRef || undefined,
    quotedReply: quote ? row.quote === quote.replySource : undefined,
    intent: row.intent,
    language: row.language,
    redactionReason: row.redactionReason,
    ...(has(client, "media") && { attachments: row.attachments })
  };
}
async function list(client, { cursor, limit, conversationRef }, group = false) {
  const chat =
    conversationRef &&
    (await Consent.findOne({
      ...live(client),
      _id: { $gte: conversationRef, $lt: conversationRef + "g" },
      enabled: true
    }).lean());
  if (conversationRef && !chat) return { channel: kind(client.facebookChannel), messages: [], nextCursor: null };
  const rows = await Message.find({
    ...visible(client, group),
    ...(chat && { contact: chat._id }),
    acknowledged: false,
    ...(cursor && { _id: { $gt: cursor } })
  })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  const page = rows.slice(0, limit);
  const allowed = await Consent.find({ ...live(client), _id: { $in: page.map(r => r.contact) }, enabled: true }).lean();
  const active = new Map(allowed.map(c => [c._id, +c.since]));
  const messages = await Promise.all(
    page.filter(r => active.get(r.contact) === +r.since).map(r => describe(client, r))
  );
  return {
    channel: kind(client.facebookChannel),
    messages,
    nextCursor: rows.length > limit ? String(page.at(-1)._id) : null
  };
}
async function ack(client, refs) {
  const filter = {
    ...live(client),
    messageRef: { $in: refs },
    ...(!has(client, "groups") && { group: { $ne: true } })
  };
  await Message.updateMany(filter, {
    $set: { acknowledged: true },
    $unset: { body: 1, wakeAt: 1, media: 1, attachments: 1, attachmentRefs: 1 }
  });
  return { acknowledged: await Message.distinct("messageRef", { ...filter, acknowledged: true }) };
}
async function history(client, conversationRef) {
  const chat = await Consent.findOne({ ...live(client), conversationRef, enabled: true }).lean();
  check(chat && (!chat.group || has(client, "groups")));
  return chat;
}
async function eventPage(client, cursor, limit = 20, signal) {
  const rich = has(client, "events");
  const filter = {
    ...live(client),
    ...(!has(client, "groups") && { group: { $ne: true } }),
    ...(cursor && { _id: { $gt: cursor } })
  };
  const items = await (rich ? Event : Message)
    .find({ ...filter, ...(!rich && { acknowledged: false }) })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .setOptions({ signal })
    .lean();
  const page = items.slice(0, limit);
  const data = page.map(r => ({
    eventRef: String(r._id),
    messageRef: r.messageRef,
    conversationRef: r.contact.slice(0, 24),
    kind: r.kind || "message",
    revision: r.revision || 1,
    occurredAt: (r.at || r.sentAt).toISOString(),
    ...(r.detail && unwrap(r.detail))
  }));
  return { events: data, nextCursor: data.at(-1)?.eventRef || cursor || null, hasMore: items.length > limit };
}
function events(client, cursor, signal) {
  if (cursor !== undefined && !/^[a-f0-9]{24}$/.test(cursor)) throw Error("invalid_cursor");
  if (has(client, "events")) return () => eventPage(client, cursor, 20, signal);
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
module.exports = {
  active,
  scope,
  live,
  ingest,
  consented,
  list,
  ack,
  cancel,
  one,
  describe,
  events,
  eventPage,
  contactId,
  attachment,
  history,
  takeOver,
  cancelPending,
  publish,
  sourceKey
};
