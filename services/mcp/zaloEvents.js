"use strict";
const { z } = require("zod");
const access = require("./policy");
const transport = require("./transport");
const catalog = require("./catalog");
const inboxByChannel = require("../zaloBot/inbox");
const waitersByChannel = require("../zaloBot/waiters");
const { forChannels } = require("../zaloBot/channels");

const query = z.strictObject({
  cursor: z.string().min(1).max(1024).optional(),
  timeout: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(value => Math.min(30, Number(value)))
    .optional()
});
const unavailable = { status: 503, headers: { "Retry-After": "2" } };

module.exports = forChannels(({ channel, select }) => {
  const inbox = select(inboxByChannel),
    waiters = select(waitersByChannel);

  async function poll(req, origin, input, signal, setDeadline) {
    const { client, challenge, digest } = await transport.bearer(req, origin);
    signal.throwIfAborted();
    const unauthorized = { status: 401, headers: challenge.headers };
    if (!client) return unauthorized;
    if (!input.success) return { status: 400, body: { error: "invalid_request" } };
    if (client.tool !== channel + "_group_send") return { status: 403 };
    // Leave legacy callers' explicit 26–30 second waits intact until a cap is saved.
    const cap = client.waitTimeoutSeconds;
    const deadline = setDeadline(Math.min(input.data.timeout ?? cap ?? 25, cap ?? 30));
    const actor = await access.principal(client, client.grant);
    signal.throwIfAborted();
    if (!actor) return { status: 403 };
    if (!catalog.names(client).includes(channel + "_group_messages_list"))
      return { body: { events: [], nextCursor: null, hasMore: false } };
    let scan;
    try {
      scan = inbox.groupEvents(client, input.data.cursor, signal);
    } catch {
      return { status: 400, body: { error: "invalid_cursor" } };
    }
    const until = Math.min(deadline, client.grant.accessUntil.getTime(), actor.until);
    const { page, reason } = await waiters.wait(client, until, signal, scan);
    signal.throwIfAborted();
    if (reason === "drain") return unavailable;
    // Keep idle timeouts out of tool activity. Audit disclosure before the
    // final authorization check, without logging query strings or event IDs.
    const record = async (decision, reason) => {
      if (page?.events.length)
        await access.receipt(req, "request", client, decision, reason, { method: channel + ".events.wait" });
    };
    await record("allow", "ok");
    signal.throwIfAborted();
    const fresh = await transport.authenticate(digest, origin, req);
    if (!fresh || fresh._id !== client._id || fresh.generation !== client.generation) {
      await record("deny", "revoked");
      return unauthorized;
    }
    if (reason === "replaced") return { status: 409, body: { error: "wait_replaced" } };
    if (reason === "quota") return { status: 429, headers: { "Retry-After": "60" } };
    if (fresh.binding !== client.binding || !(await access.principal(fresh, fresh.grant))) {
      await record("deny", "revoked");
      return { status: 403 };
    }
    if (fresh.grant.accessUntil <= new Date()) {
      await record("deny", "revoked");
      return unauthorized;
    }
    return { body: page };
  }

  async function wait(req, res, origin) {
    const started = Date.now();
    const input = query.safeParse(req.query);
    const controller = new AbortController();
    const stopped = Promise.withResolvers();
    const abort = () => {
      stopped.resolve(unavailable);
      controller.abort();
    };
    // Bound the entire request, including a stuck claim, scan, release or
    // permission check. Allow one second for the final scan and revalidation.
    let timer;
    const setDeadline = seconds => {
      clearTimeout(timer);
      const deadline = started + seconds * 1000;
      timer = setTimeout(abort, Math.max(0, deadline + 1000 - Date.now()));
      return deadline;
    };
    setDeadline(input.data?.timeout ?? 30);
    res.once("close", abort);
    try {
      const {
        status = 200,
        headers,
        body
      } = await Promise.race([stopped.promise, poll(req, origin, input, controller.signal, setDeadline)]);
      if (res.destroyed || res.headersSent) return;
      if (headers) res.set(headers);
      res.status(status);
      return body ? res.json(body) : res.end();
    } finally {
      clearTimeout(timer);
      res.off("close", abort);
    }
  }
  return { wait };
});
