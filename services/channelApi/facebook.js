"use strict";
const { z, ref, hash, message, check, parse } = require("../zaloBot/common");
const { can } = require("../adminPermissions");
const { Message } = require("../../models/Facebook");
const { eligible, slotPattern } = require("../facebook/config");
const accounts = require("../facebook/accounts");
const inbox = require("../facebook/inbox");
const delivery = require("../facebook/delivery");
const access = require("../mcp/policy");
const transport = require("../egress/transport");
const { safeIncoming } = require("../mcp/chatText");

async function resolve(actor, account) {
  check(eligible(actor) && can(actor, "mcp.read"), "unavailable", 403);
  const row = await accounts.read();
  check(row.owner === String(actor._id), "unavailable", 403);
  const cfg = accounts.resolve(row, parse(z.string().regex(slotPattern), account));
  check(cfg && cfg.owner === String(actor._id), "unavailable", 404);
  const client = await inbox.active(access, cfg);
  const page = cfg.channel === "page";
  const methods = ["connection"];
  if (page) methods.push("getPage", "getSubscribedApps");
  if (client) {
    methods.push("messages");
    if (client.facebookReply) {
      methods.push("replyText", "deliveryStatus");
      if (page && client.facebookPhotos) methods.push("replyPhoto");
    }
  }
  return {
    methods,
    key: hash(account, cfg.account),
    revision: hash(
      row.revision,
      cfg.version,
      cfg.token,
      cfg.key,
      client?._id,
      client?.generation,
      client?.binding,
      client?.grant?.issuedAt,
      methods
    ),
    secrets: [cfg.token, cfg.key, cfg.verify, cfg.notify?.key, cfg.session?.cookie],
    cfg,
    client
  };
}
async function graph(cfg, method, guard) {
  const profile = method === "getPage";
  const path = profile
    ? "/me?fields=id,name"
    : "/" + cfg.account + "/subscribed_apps?fields=subscribed_fields&limit=50";
  const signal = AbortSignal.timeout(10000);
  const agent = await transport.agent("facebook", true, signal);
  check(await guard(), "stale");
  const response = await transport.fetchJSON(
    new URL("https://graph.facebook.com/v27.0" + path),
    {
      method: "GET",
      signal,
      headers: { Authorization: "Bearer " + cfg.token }
    },
    agent
  );
  check(response.ok, "apiPageError", 502);
  const result = await response.json();
  if (profile) {
    check(result?.id === cfg.account, "apiPageError", 502);
    return { name: safeIncoming(result.name)?.slice(0, 100) || null, matches: true };
  }
  check(Array.isArray(result?.data), "apiPageError", 502);
  return {
    applications: result.data.length,
    messages: result.data.some(
      app => Array.isArray(app?.subscribed_fields) && app.subscribed_fields.includes("messages")
    ),
    more: !!result.paging?.next
  };
}
async function plan({ methods, cfg, client }, method, params) {
  check(methods.includes(method), "invalid", 400);
  const preview = { channel: cfg.channel, account: "••••" + cfg.account.slice(-4) };
  if (method === "messages") {
    const { cursor } = parse(
      z.strictObject({
        cursor: z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .optional()
      }),
      params
    );
    return { preview, run: () => inbox.list(client, { cursor, limit: 10 }) };
  }
  if (method === "deliveryStatus") {
    const { requestId } = parse(z.strictObject({ requestId: z.string().regex(/^[a-f0-9]{64}$/) }), params);
    return {
      preview: { ...preview, requestId },
      run: () => delivery.status(client, requestId).catch(() => check(false, "stale"))
    };
  }
  if (method === "replyText" || method === "replyPhoto") {
    const data = parse(
      z.strictObject({
        replyToMessageRef: ref,
        ...(method === "replyText"
          ? { text: message }
          : { photo: z.strictObject({ base64: z.string().min(1).max(2796204) }) })
      }),
      params
    );
    if (data.photo) check(Buffer.byteLength(data.photo.base64, "base64") <= 2 * 1024 * 1024, "apiFileLimit", 400);
    const live = () =>
      Message.exists({
        ...inbox.live(client),
        acknowledged: false,
        messageRef: data.replyToMessageRef,
        requestId: { $exists: false }
      });
    check(await live(), "stale");
    const info = await delivery.preview(client, data).catch(error => {
      if (error.i18nKey) throw error;
      check(false, "stale");
    });
    check(info.canSend, "unavailable", 403);
    return {
      preview: { ...preview, ...info, ...(data.photo && { bytes: Buffer.byteLength(data.photo.base64, "base64") }) },
      binding: info.expiresAt,
      run: (guard, eventId) =>
        delivery
          .enqueue(client, { ...data, eventId }, async () => (await guard()) && !!(await live()))
          .catch(() => check(false, "stale"))
    };
  }
  parse(z.strictObject({}), params);
  if (method === "connection") return { preview, run: () => ({ ...preview, linked: !!client, methods }) };
  return { preview, run: guard => graph(cfg, method, guard) };
}
module.exports = { channel: "facebook", resolve, plan };
