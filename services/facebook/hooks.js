"use strict";
const { createHmac } = require("node:crypto");
const { z } = require("zod");
const { Nonce } = require("../../models/Facebook");
const { equal } = require("../zaloBot/common");
const accounts = require("./accounts");
const { numeric } = require("./config");
const inbox = require("./inbox");
const delivery = require("./delivery");
const access = require("../mcp/policy");

async function verify(req, res) {
  res.set("Cache-Control", "no-store");
  const cfg = await accounts.get("page").catch(() => null);
  if (!cfg) return res.status(404).end();
  const q = req.query;
  const value = q["hub.challenge"];
  if (
    q["hub.mode"] !== "subscribe" ||
    !equal(cfg.verify, q["hub.verify_token"]) ||
    typeof value !== "string" ||
    !/^[\w.-]{1,256}$/.test(value)
  )
    return res.status(403).end();
  try {
    await accounts.observe(cfg, true);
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
    if (entry?.id !== account || !Array.isArray(entry.messaging)) continue;
    for (const item of entry.messaging) {
      const m = item?.message;
      if (
        item?.recipient?.id !== account ||
        !numeric(item?.sender?.id) ||
        item.sender.id === account ||
        !m ||
        m.is_echo ||
        m.is_deleted ||
        typeof m.text !== "string" ||
        !m.mid
      )
        continue;
      rows.push({ peer: item.sender.id, mid: m.mid, text: m.text, timestamp: item.timestamp, mode: "page" });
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
    text: z.string().min(1).max(4096)
  }),
  z.strictObject({ ...packet, action: z.literal("claim"), mode }),
  z.strictObject({
    ...packet,
    action: z.literal("receipt"),
    requestId: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.enum(["sent", "failed", "unknown"])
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
  await accounts.observe(cfg);
  if (m.action === "claim") return res.json({ job: await delivery.claim(access, cfg, m.mode) });
  if (m.action === "receipt") await delivery.finish(cfg.channel, m.requestId, m.state);
  else {
    const client = await inbox.active(access, cfg);
    if (client) await inbox.ingest(cfg, client, m);
  }
  return res.status(204).end();
}
function receive(channel) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const cfg = await accounts.get(channel).catch(() => undefined);
    if (cfg === undefined) return res.status(503).end();
    if (!cfg) return res.status(404).end();
    if (!signed(req, cfg)) return res.status(403).end();
    try {
      if (channel === "personal") return await relay(req, res, cfg);
      const rows = events(req.body, cfg.account);
      if (rows.length) {
        await accounts.observe(cfg);
        const client = await inbox.active(access, cfg);
        if (client) for (const row of rows) await inbox.ingest(cfg, client, row);
      }
      return res.status(200).end();
    } catch {
      return res.status(503).end();
    }
  };
}
module.exports = { verify, receive, signed, events };
