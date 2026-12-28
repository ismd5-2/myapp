"use strict";
const { z } = require("zod");
const access = require("./policy");
const transport = require("./transport");
const catalog = require("./catalog");
const inboxByChannel = require("../zaloBot/inbox");
const waitersByChannel = require("../zaloBot/waiters");

const query = z.strictObject({
  kind: z.enum(["group", "private"]).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  timeout: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(value => Math.min(30, Number(value)))
    .default(25)
});

const { forChannels } = require("../zaloBot/channels");
module.exports = forChannels(({ channel, select }) => {
  const inbox = select(inboxByChannel),
    waiters = select(waitersByChannel);
  async function wait(req, res, origin) {
    const started = Date.now();
    const { client, challenge, digest } = await transport.bearer(req, origin);
    const unauthorized = () => res.set(challenge.headers).status(401).end();
    if (!client) return unauthorized();
    const input = query.safeParse(req.query);
    if (!input.success) return res.status(400).json({ error: "invalid_request" });
    if (client.tool !== channel + "_group_send") return res.status(403).end();
    const actor = await access.principal(client, client.grant);
    if (!actor) return res.status(403).end();
    // Grants without group read permission have no visible group stream.
    const personal = input.data.kind === "private";
    if (channel !== "zalo" && input.data.kind) return res.status(400).json({ error: "invalid_request" });
    if (!catalog.names(client).includes(channel + (personal ? "_private_messages_list" : "_group_messages_list")))
      return res.json({ events: [], nextCursor: null, hasMore: false });
    let scan;
    try {
      scan = inbox.groupEvents(client, input.data.cursor, personal);
    } catch {
      return res.status(400).json({ error: "invalid_cursor" });
    }
    if (res.destroyed) return;
    const deadline = Math.min(started + input.data.timeout * 1000, client.grant.accessUntil.getTime(), actor.until);
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once("close", abort);
    try {
      const { page, reason } = await waiters.wait(client, deadline, controller.signal, scan, personal);
      if (res.destroyed) return;
      if (reason === "drain") return res.set("Retry-After", "2").status(503).end();
      // Keep idle timeouts out of tool activity. Audit disclosure before the
      // final authorization check, without logging query strings or event IDs.
      const record = async (decision, reason) => {
        if (page?.events.length)
          await access.receipt(req, "request", client, decision, reason, { method: channel + ".events.wait" });
      };
      await record("allow", "ok");
      const fresh = await transport.authenticate(digest, origin, req);
      if (!fresh || fresh._id !== client._id || fresh.generation !== client.generation) {
        await record("deny", "revoked");
        return unauthorized();
      }
      if (reason === "replaced") return res.status(409).json({ error: "wait_replaced" });
      if (reason === "quota") return res.set("Retry-After", "60").status(429).end();
      if (fresh.binding !== client.binding || !(await access.principal(fresh, fresh.grant))) {
        await record("deny", "revoked");
        return res.status(403).end();
      }
      if (fresh.grant.accessUntil <= new Date()) {
        await record("deny", "revoked");
        return unauthorized();
      }
      if (!res.destroyed) res.json(page);
    } finally {
      res.off("close", abort);
    }
  }
  return { wait };
});
