"use strict";
const { z, hash, wrap, unwrap, day, check } = require("../zaloBot/common");
const { Message, Consent, Preference } = require("../../models/Facebook");
const { numeric } = require("./config");
const { has, classify } = require("./agentPolicy");
const inbox = require("./inbox");
const graph = require("./pageGraph");

const input = z.strictObject({
  conversationRef: z.string().regex(/^[a-f0-9]{24}$/),
  limit: z.number().int().positive().default(10),
  includeAttachments: z.boolean().default(false),
  cursor: z.string().min(1).max(16384).optional()
});
const fields = "id,created_time,from,to,message,attachments,tags";
const graphId = v => typeof v === "string" && /^[a-zA-Z0-9_:-][a-zA-Z0-9_:+=.-]{0,511}$/.test(v);
const failure = () => check(false, "apiPageError", 502);
function timestamp(value) {
  if (/^\d{10}$/.test(value)) return Number(value) * 1000;
  if (/^\d{13}$/.test(value)) return Number(value);
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function resume(cursor, scope) {
  if (!cursor) return {};
  let state;
  try {
    state = unwrap(cursor);
  } catch {
    check(false, "invalid", 400);
  }
  check(state?.scope === scope && state.expires > Date.now(), "stale");
  return state;
}

async function findThread(get, account, peer, owner) {
  const threadFields = owner ? "id,participants,is_owner" : "id,participants";
  const result = await get(account + "/conversations", {
    platform: "messenger",
    user_id: peer,
    fields: threadFields
  });
  if (!Array.isArray(result.data)) failure();
  if (!result.data.length && !result.paging?.next) return null;
  const [only] = result.data;
  if (result.data.length === 1 && graphId(only?.id) && !only.participants) {
    const details = await get(only.id, { fields: threadFields });
    if (details.id !== only.id) failure();
    result.data = [details];
  }
  const thread = result.data.find(item => {
    const people = item?.participants?.data;
    return (
      Array.isArray(people) &&
      people.length === 2 &&
      people.some(p => p?.id === account) &&
      people.some(p => p?.id === peer)
    );
  });
  if (!graphId(thread?.id)) failure();
  if (owner) check(thread.is_owner === true, "unavailable", 403);
  return thread.id;
}

function shape(item, peer, account, includeAttachments) {
  const incoming = item.from?.id === peer;
  const to = item.to?.data;
  if ((!incoming && item.from?.id !== account) || to?.length !== 1 || to[0]?.id !== (incoming ? account : peer))
    failure();
  const text = typeof item.message === "string" ? item.message.trim() : "";
  const files = item.attachments?.data;
  const hasFiles = Array.isArray(files) && files.length > 0;
  const clean = text && classify(text);
  if (text && !clean) return null;
  if (!text && !hasFiles) return null;
  const tags = item.tags?.data;
  return {
    direction: incoming ? "inbound" : "outbound",
    sentAt: new Date(timestamp(item.created_time)).toISOString(),
    text: clean?.text || "",
    ...(Array.isArray(tags) && tags.some(t => t?.name === "read") && { readTag: true }),
    ...(hasFiles && includeAttachments && { attachmentCount: files.length })
  };
}

async function session(cfg, client, conversationRef, cursor, guard) {
  const chat = await inbox.history(client, conversationRef);
  const context = { ...inbox.scope(client), contact: chat._id, since: chat.since, mode: "page" };
  const anchor = await Message.findOne({
    ...context,
    expires: { $gt: new Date() },
    removed: { $ne: true },
    acknowledged: false,
    $or: [{ target: { $exists: true } }, { replyTarget: { $exists: true } }]
  })
    .sort({ sentAt: -1 })
    .select("target replyTarget revision")
    .lean();
  check(anchor, "stale");
  const { peer } = unwrap(anchor.target || anchor.replyTarget);
  check(numeric(peer) && peer !== cfg.account && inbox.contactId(client, peer, "page") === chat._id, "stale");
  const scope = hash("fb-page-history", cfg.account, context, client.binding, client.grant.issuedAt);
  const state = resume(cursor, scope);
  const admitted = async () =>
    (await guard()) &&
    !!(await Message.exists({
      ...context,
      _id: anchor._id,
      revision: anchor.revision,
      acknowledged: false,
      removed: { $ne: true },
      expires: { $gt: new Date() }
    })) &&
    !!(await Consent.exists({
      ...inbox.live(client),
      _id: chat._id,
      enabled: true,
      since: chat.since,
      epoch: chat.epoch
    })) &&
    !(await Preference.exists({ _id: chat.preference, off: true }));

  const floor = Math.max(+client.grant.issuedAt, +chat.since + 1, Date.now() - day);
  return { scope, peer, context, state, floor, admitted, get: graph.reader(cfg, admitted) };
}

async function localRows(context, sources) {
  const rows = await Message.find({ ...context, source: { $in: sources } })
    .select("source messageRef acknowledged removed revision expires body")
    .lean();
  return new Map(rows.map(row => [row.source, row]));
}

function project(item, row, peer, cfg, client, includeAttachments) {
  const msg = shape(item, peer, cfg.account, includeAttachments && client.facebookAttachments);
  if (!msg) return null;
  if (msg.direction === "inbound" && row) {
    msg.messageRef = row.messageRef;
    msg.revision = row.revision;
    // Use the current filtered webhook version and its revocable file references.
    const body = unwrap(row.body);
    msg.text = typeof body === "string" ? body : body.text;
    if (client.facebookAttachments && includeAttachments && body.items)
      msg.attachments = body.items.map(({ attachmentRef, type }) => ({ attachmentRef, type }));
  }
  return msg;
}

function checkAccessError(error) {
  // Revocation or a failed local guard invalidates the entire response, even on the last page.
  if (error.statusCode && error.statusCode < 500) throw error;
}

async function detail(get, entry) {
  if (entry.created_time && entry.from && entry.to && (entry.message !== undefined || entry.attachments)) return entry;
  let item;
  try {
    item = await get(entry.id, { fields });
  } catch (error) {
    checkAccessError(error);
    return null;
  }
  if (item.id !== entry.id || (entry.created_time && timestamp(item.created_time) !== timestamp(entry.created_time)))
    failure();
  return item;
}

// Cursor state is private to this Page, grant and consent period. Keep only the
// position in Meta's stream. Never store messages or turn a history row into a job.
async function read(cfg, client, args, guard, verify) {
  check(cfg.channel === "page" && has(client, "pageHistory") && client.grant?.issuedAt, "unavailable", 403);
  const { conversationRef, limit, includeAttachments, cursor } = input.parse(args);
  const { scope, peer, context, state, floor, admitted, get } = await session(
    cfg,
    client,
    conversationRef,
    cursor,
    guard
  );
  const thread = state.thread || (await findThread(get, cfg.account, peer, !!verify));
  const messages = [];
  let first = true;
  const sources = new Map();
  const visited = new Set(state.after ? [state.after] : []);
  const seen = new Set();
  let after = state.after,
    skip = state.skip,
    reason,
    nextCursor = null;
  let ceiling = state.ceiling || Date.now() + 30000;
  const position = (start, last) =>
    wrap({ scope, thread, after: start, skip: last, ceiling, expires: Date.now() + 300000 });
  let bytes = 0;
  if (!thread) reason = "unavailable";
  pages: while (thread && !reason) {
    let result;
    try {
      // One provider batch is bounded independently of the caller's total.
      result = await get(
        thread + "/messages",
        { fields, limit: skip ? 50 : Math.min(limit - messages.length, 50) },
        after
      );
    } catch (error) {
      checkAccessError(error);
      if (!messages.length) throw error;
      reason = "provider";
      break;
    }
    if (!Array.isArray(result.data)) failure();
    let batch = result.data;
    if (skip) {
      const index = batch.findIndex(m => m?.id === skip);
      check(index !== -1, "stale");
      batch = batch.slice(index + 1);
      skip = null;
    }
    const keys = batch.map(m => {
      if (!graphId(m?.id)) failure();
      return inbox.sourceKey(cfg, peer, "page", m.id);
    });
    const bySource = await localRows(context, keys);
    for (const [i, entry] of batch.entries()) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      if (timestamp(entry.created_time) < floor) break pages;
      const row = bySource.get(keys[i]);
      const newest = first;
      first = false;
      if (newest && verify) check(row?.messageRef === verify.messageRef && row.revision === verify.revision, "stale");
      if (row && (row.acknowledged || row.removed || +row.expires <= Date.now())) continue;
      const item = await detail(get, entry);
      if (!item) {
        reason = "details_unavailable";
        break pages;
      }
      const when = timestamp(item.created_time);
      if (!Number.isFinite(when) || when > ceiling) failure();
      if (when < floor) break pages;
      ceiling = when;
      const text = typeof item.message === "string" ? item.message.trim() : "";
      if (item.from?.id === peer && /^\/ai (on|off)$/i.test(text)) {
        check(!/off$/i.test(text), "stale");
        break pages;
      }
      const msg = project(item, row, peer, cfg, client, includeAttachments);
      if (newest && verify) {
        check(msg?.direction === "inbound" && msg.text === (classify(text)?.text || ""), "stale");
        if (verify.faq)
          check(!item.attachments?.data?.length && msg.text && msg.text === text && !row.recovered, "stale");
      }
      if (!msg) continue;
      if (msg.direction === "inbound") sources.set(keys[i], row?.revision);
      messages.push(msg);
      bytes += Buffer.byteLength(JSON.stringify(msg));
      if (messages.length === limit || bytes >= 512 * 1024) {
        if (i + 1 < batch.length) nextCursor = position(after, entry.id);
        else if (result.paging?.next) {
          try {
            nextCursor = position(graph.nextPage(result, visited));
          } catch {
            reason = "pagination";
          }
        }
        if (messages.length < limit && nextCursor) reason = "response_size";
        break pages;
      }
    }
    try {
      after = graph.nextPage(result, visited);
    } catch {
      reason = "pagination";
    }
    if (!after) break;
  }
  // ACK, edits, expiry and deletion may race a slow provider read.
  const current = await localRows(context, [...sources.keys()]);
  for (const [key, revision] of sources) {
    const row = current.get(key);
    check(
      row?.revision === revision && !row?.acknowledged && !row?.removed && (!row || +row.expires > Date.now()),
      "stale"
    );
  }
  check(await admitted(), "stale");
  return {
    conversationRef,
    effectiveLimit: limit,
    returnedCount: messages.length,
    messages: messages.reverse(),
    nextCursor,
    partial: !!reason,
    reason: reason || null
  };
}

module.exports = { input, read, findThread, graphId, timestamp, fields, shape, detail };
