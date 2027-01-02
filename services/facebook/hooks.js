"use strict";
const { createHmac } = require("node:crypto");
const { z } = require("zod");
const { Nonce } = require("../../models/Facebook");
const { equal } = require("../zaloBot/common");
const accounts = require("./accounts");
const { numeric } = require("./config");
const inbox = require("./inbox");
const { extract } = require("./media");
const delivery = require("./delivery");
const pageEvents = require("./pageEvents");
const access = require("../mcp/policy");

async function verify(req, res) {
  res.set("Cache-Control", "no-store");
  const pages = await accounts
    .read()
    .then(row => accounts.valid(row, "page"))
    .catch(() => []);
  if (!pages.length) return res.status(404).end();
  const q = req.query;
  const value = q["hub.challenge"];
  const matched = pages.filter(cfg => equal(cfg.verify, q["hub.verify_token"]));
  if (q["hub.mode"] !== "subscribe" || !matched.length || typeof value !== "string" || !/^[\w.-]{1,256}$/.test(value))
    return res.status(403).end();
  try {
    await Promise.all(matched.map(cfg => accounts.observe(cfg, true)));
  } catch {
    return res.status(503).end();
  }
  return res.type("text/plain").send(value);
}
function signed(req, cfg) {
  if (!Buffer.isBuffer(req.rawBody)) return false;
  const expected = "sha256=" + createHmac("sha256", cfg.key).update(req.rawBody).digest("hex");
  return equal(expected, req.get(cfg.channel === "page" ? "x-hub-signature-256" : "x-bridge-signature-256"));
}
function events(data, account) {
  if (data?.object !== "page" || !Array.isArray(data.entry)) return [];
  const rows = [];
  for (const entry of data.entry) {
    if (entry?.id !== account) continue;
    // A standby delivery is a routing signal, never a new customer turn.
    if (Array.isArray(entry.standby))
      for (const item of entry.standby) {
        const peer = item?.sender?.id,
          timestamp = item?.timestamp;
        if (item?.recipient?.id !== account || !numeric(peer) || peer === account || !Number.isSafeInteger(timestamp))
          continue;
        const m = item.message;
        if (typeof m?.text === "string" && m.text.trim().toLowerCase() === "/ai off")
          rows.push({ mode: "page", peer, mid: m.mid, text: "/ai off", timestamp });
        else rows.push({ kind: "standby", peer, timestamp });
      }
    if (!Array.isArray(entry.messaging)) continue;
    for (const item of entry.messaging) {
      const event = pageEvents.parse(item, account);
      if (event) {
        rows.push(event);
        continue;
      }
      const m = item?.message;
      if (
        item?.recipient?.id === account &&
        numeric(item?.sender?.id) &&
        item.sender.id !== account &&
        m?.mid &&
        !m.is_echo &&
        m.is_deleted
      ) {
        rows.push({
          peer: item.sender.id,
          mid: m.mid,
          text: "",
          kind: "unsend",
          timestamp: item.timestamp,
          mode: "page"
        });
        continue;
      }
      if (
        item?.recipient?.id !== account ||
        !numeric(item?.sender?.id) ||
        item.sender.id === account ||
        !m ||
        m.is_echo ||
        m.is_deleted ||
        (m.text !== undefined && typeof m.text !== "string") ||
        !m.mid
      )
        continue;
      const attachments = extract(m.attachments);
      if (!m.text && !attachments.length) continue;
      rows.push({
        peer: item.sender.id,
        mid: m.mid,
        text: m.text || "",
        ...(attachments.length && { attachments }),
        ...(typeof m.reply_to?.mid === "string" && { quote: m.reply_to.mid }),
        timestamp: item.timestamp,
        mode: "page"
      });
    }
  }
  return rows;
}
const packet = { account: z.string().refine(numeric), nonce: z.string().regex(/^[a-f0-9]{32}$/), at: z.number().int() };
const mode = z.enum(["standard", "e2ee"]);
const bridge = z.discriminatedUnion("action", [
  z.strictObject({
    ...packet,
    action: z.literal("receive"),
    mode,
    peer: z.string().refine(numeric),
    mid: z.string().min(1).max(256),
    timestamp: z.number().int(),
    text: z.string().max(4096),
    kind: z
      .enum(["message", "edit", "unsend", "readThrough", "read", "delivered", "played", "reaction", "typing", "human"])
      .optional(),
    quote: z.string().max(256).optional(),
    emoji: z.string().max(64).optional(),
    typing: z.boolean().optional(),
    sender: z.string().refine(numeric).optional(),
    group: z.boolean().optional(),
    addressed: z.boolean().optional(),
    files: z
      .array(
        z.strictObject({
          reference: z
            .string()
            .regex(/^[\w-]{16}$/)
            .optional(),
          url: z.string().max(4096).optional(),
          type: z.enum(["image", "file", "voice", "audio", "sticker", "video", "document"]),
          bytes: z.number().int().nonnegative().max(require("../mcp/attachmentLimits").maxBytes)
        })
      )
      .max(8)
      .optional()
  }),
  z.strictObject({
    ...packet,
    action: z.literal("claim"),
    mode,
    dropped: z.number().int().nonnegative().optional(),
    attempts: z.number().int().nonnegative().optional()
  }),
  z.strictObject({
    ...packet,
    action: z.literal("receipt"),
    requestId: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum(["sent", "failed", "unknown"]),
    providerId: z.string().min(1).max(256).optional(),
    providerAt: z.number().int().positive().optional()
  })
]);
async function relay(req, res, cfg) {
  const payload = bridge.safeParse(req.body);
  if (!payload.success || payload.data.account !== cfg.account || Math.abs(Date.now() - payload.data.at) > 60000)
    return res.status(400).end();
  const m = payload.data;
  try {
    await Nonce.create({ _id: m.nonce, expires: new Date(Date.now() + 150000) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).end();
    throw err;
  }
  const job = await handle(cfg, m);
  if (m.action === "claim") return res.json({ job });
  return res.status(204).end();
}
async function handle(cfg, m) {
  await accounts.observe(cfg);
  if (m.action === "claim") return delivery.claim(access, cfg, m.mode);
  if (m.action === "receipt") await delivery.finish(cfg, m.requestId, m.state, m);
  else {
    const client = await inbox.active(access, cfg);
    if (client) await inbox.ingest(cfg, client, m);
  }
}
function receive(channel) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      // Built-in sessions accept signed packets only over their private child pipe.
      const candidates = accounts.valid(await accounts.read(), channel).filter(cfg => !cfg.session);
      if (!candidates.length) return res.status(404).end();
      const matched = candidates.filter(cfg => signed(req, cfg));
      if (!matched.length) return res.status(403).end();
      if (channel === "personal") return await relay(req, res, matched[0]);
      for (const cfg of matched) {
        const rows = events(req.body, cfg.account);
        if (!rows.length) continue;
        await accounts.observe(cfg);
        const client = await inbox.active(access, cfg);
        if (client) for (const row of rows) await pageEvents.apply(cfg, client, row);
      }
      return res.status(200).end();
    } catch {
      return res.status(503).end();
    }
  };
}
module.exports = { verify, receive, signed, events, bridge, handle };
