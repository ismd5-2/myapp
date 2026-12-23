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
async function snapshot(user, lang) {
  const notification = require("./notification");
  const now = Date.now();
  const rows = await require("../models/Notification")
    .find({
      ...notification.visibleTo(user._id, user),
      source: "system",
      "data.approvalId": { $exists: false },
      $or: [{ type: "notifyvn", category: "messages" }, { category: { $in: ["system", "addons"] } }],
      createdAt: { $gte: new Date(now - 300000), $lte: new Date(now) }
    })
    .select("title titleKey message messageKey params type createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .limit(20)
    .lean();
  const items = [];
  for (const row of rows.reverse()) {
    const { title, message } = notification.serialize(row, lang);
    if (!message || sensitive.test([title, message].join(" ")) || title === "Yêu cầu phê duyệt đăng nhập") continue;
    items.push({
      id: String(row._id),
      title: String(title || "").slice(0, 90),
      message: String(message).slice(0, 350),
      at: row.createdAt.getTime()
    });
  }
  return { now, items };
}
function events(req, res) {
  // Authorization can finish after the request passed the lifecycle middleware.
  const lifecycle = require("./nodeLifecycle");
  if (lifecycle.isDraining()) return lifecycle.rejectDraining(res);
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
        const data = await snapshot(auth.user, req.lang);
        if (ended) return;
        const writable = res.write("data: " + JSON.stringify(data) + "\n\n");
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
module.exports = { send, input, events, wake, close, snapshot };
