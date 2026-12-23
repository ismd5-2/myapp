"use strict";
const { createHash } = require("node:crypto");
const { z } = require("zod");
const AppError = require("./appError");

// Neither a recipient nor a URL, command, delivery option or arbitrary data is accepted.
const text = max =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^<>\p{Cc}\p{Cf}]+$/u);
const input = z.strictObject({
  eventId: z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/),
  title: text(80).optional(),
  message: text(350)
});
const sensitive =
  /\botp\b|mã (?:xác thực|xác minh|đăng nhập)|verification code|login code|one.time password|mật khẩu|password|\b(?:qit_|bearer )/iu;

async function send(userId, source, identity, body) {
  const result = input.safeParse(body);
  if (!result.success || !userId || !identity || !["API", "MCP"].includes(source))
    throw new AppError(400, "errors.validation");
  const { title, message, eventId } = result.data;
  if (sensitive.test([title, message].join(" "))) throw new AppError(400, "errors.validation");
  const digest = createHash("sha256")
    .update(JSON.stringify([source, String(identity), eventId]))
    .digest("hex");
  const heading = title ? source + " · " + title : source;
  const item = await require("./notification").create({
    userId,
    type: "notifyvn",
    category: "messages",
    title: heading,
    message,
    dedupeKey: "notifyvn:" + digest,
    skipPush: true,
    skipEmail: true,
    forceInApp: true
  });
  if (item.title !== heading || item.message !== message) throw new AppError(409, "errors.validation");
  return { id: String(item.id) };
}

// Native listeners share the same per-account event and cluster fan-out as the web inbox.
// A signal never carries a payload. Reauthorize before selecting a fresh, minimal projection.
const listeners = new Map();
function wake(channel) {
  for (const refresh of listeners.get(channel) || []) refresh();
}
function close() {
  for (const group of listeners.values()) for (const refresh of group) refresh.stop();
}
const pageSize = 20;
const position = /^([1-9]\d{0,14}):([a-f0-9]{24})$/;

function resumeHeader(req) {
  const value = req.get("Last-Event-ID");
  if (value == null || value === "init" || value === "recent" || position.test(value)) return value;
  throw new AppError(400, "errors.validation");
}

async function snapshot(user, lang, cursor) {
  const notification = require("./notification");
  const now = Date.now();
  // New pairings start at a server boundary. Never use the phone clock.
  const baseline = (now - 1) + ":ffffffffffffffffffffffff";
  if (cursor === "init") return { now, items: [], cursor: baseline, more: false };
  const after = cursor && position.exec(cursor);
  const filter = {
    ...notification.visibleTo(user._id, user),
    source: "system",
    "data.approvalId": { $exists: false },
    $or: [{ type: "notifyvn", category: "messages" }, { category: { $in: ["system", "addons"] } }],
    createdAt: { $lte: new Date(now) }
  };
  if (after) {
    // The anchor may already have been deleted. Keep the category predicate intact.
    const time = new Date(Number(after[1]));
    filter.createdAt.$gte = time;
    filter.$and = [{ $or: [{ createdAt: { $gt: time } }, { createdAt: time, _id: { $gt: after[2] } }] }];
  } else {
    filter.createdAt.$gte = new Date(now - 300000);
  }
  const direction = after ? 1 : -1;
  const rows = await require("../models/Notification")
    .find(filter)
    .select("title titleKey message messageKey params type createdAt")
    .sort({ createdAt: direction, _id: direction })
    .limit(after ? pageSize + 1 : pageSize)
    .lean();
  const more = rows.length > pageSize;
  if (more) rows.pop();
  if (!after) rows.reverse();
  const last = rows.at(-1);

  const items = [];
  for (const row of rows) {
    const { title, message } = notification.serialize(row, lang);
    if (!message || sensitive.test([title, message].join(" ")) || title === "Yêu cầu phê duyệt đăng nhập") continue;
    items.push({
      id: String(row._id),
      title: String(title || "").slice(0, 90),
      message: String(message).slice(0, 350),
      at: row.createdAt.getTime()
    });
  }
  if (!cursor) return { now, items };
  // Advance across filtered rows too, including an entirely silent page.
  const next = last ? last.createdAt.getTime() + ":" + last._id : after ? cursor : baseline;
  return { now, items, cursor: next, more };
}
function events(req, res) {
  // Authorization can finish after the request passed the lifecycle middleware.
  const lifecycle = require("./nodeLifecycle");
  if (lifecycle.isDraining()) return lifecycle.rejectDraining(res);
  let cursor = resumeHeader(req);
  const channel = require("./realtime").userChannel(req.user._id);
  const group = listeners.get(channel) || new Set();
  if (group.size >= 5) return res.set("Retry-After", "60").apiError(429, "notifyvn.limit");
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders();
  let ended = false;
  let busy = false;
  let pending = false;
  const heartbeat = setInterval(() => {
    if (!res.write(": keepalive\n\n")) stop();
  }, 20000);
  const expiry = setTimeout(stop, 300000);
  function stop() {
    if (ended) return;
    ended = true;
    clearInterval(heartbeat);
    clearTimeout(expiry);
    group.delete(refresh);
    if (!group.size) listeners.delete(channel);
    if (!res.destroyed) res.end();
  }
  async function refresh() {
    if (ended) return;
    if (busy) {
      pending = true;
      return;
    }
    busy = true;
    try {
      do {
        pending = false;
        const key = req.get("X-Tool-Key") || req.get("X-API-Key");
        const auth = await require("./auth").authenticateApiKey(key, { details: true });
        if (
          !auth ||
          auth.id !== req.apiKeyId ||
          String(auth.user._id) !== String(req.user._id) ||
          !auth.scopes.includes("notifyvn.read")
        )
          return stop();
        const data = await snapshot(auth.user, req.lang, cursor);
        if (ended) return;
        cursor = data.cursor;
        const id = cursor ? "id: " + cursor + "\n" : "";
        const writable = res.write(id + "data: " + JSON.stringify(data) + "\n\n");
        if (data.more) pending = true;
        req.recordFirstEvent?.();
        if (!writable) stop();
      } while (!ended && pending);
    } catch {
      stop();
    } finally {
      busy = false;
    }
  }
  refresh.stop = stop;
  listeners.set(channel, group);
  group.add(refresh);
  res.once("close", stop);
  res.once("error", stop);
  refresh();
}
module.exports = { send, input, events, wake, close, snapshot, resumeHeader };
