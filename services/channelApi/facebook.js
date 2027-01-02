"use strict";
const { z, ref, hash, message, check, parse } = require("../zaloBot/common");
const { can } = require("../adminPermissions");
const { Message } = require("../../models/Facebook");
const { eligible, slotPattern } = require("../facebook/config");
const accounts = require("../facebook/accounts");
const inbox = require("../facebook/inbox");
const delivery = require("../facebook/delivery");
const access = require("../mcp/policy");
const graph = require("../facebook/pageGraph");
const history = require("../facebook/pageHistory");

async function resolve(actor, account) {
  check(eligible(actor) && can(actor, "mcp.read"), "unavailable", 403);
  const row = await accounts.read();
  check(row.owner === String(actor._id), "unavailable", 403);
  const cfg = accounts.resolve(row, parse(z.string().regex(slotPattern), account));
  check(cfg && cfg.owner === String(actor._id), "unavailable", 404);
  const client = await inbox.active(access, cfg);
  const page = cfg.channel === "page";
  const methods = ["connection"];
  if (page) methods.push("getPage", "getSubscribedApps", "getPageInbox");
  if (client) {
    methods.push("messages");
    if (page && client.facebookFeatures?.includes("pageHistory")) methods.push("pageConversationMessages");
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
      cfg.appId,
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
async function plan({ methods, cfg, client }, method, params) {
  check(methods.includes(method), "invalid", 400);
  const preview = { channel: cfg.channel, account: "••••" + cfg.account.slice(-4) };
  if (method === "pageConversationMessages") {
    const args = parse(history.input, params);
    return {
      preview: { ...preview, conversationRef: args.conversationRef, limit: args.limit, older: !!args.cursor },
      run: guard => history.read(cfg, client, args, guard)
    };
  }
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
  return { preview, run: guard => graph.inspect(cfg, method, guard) };
}
module.exports = { channel: "facebook", resolve, plan };
