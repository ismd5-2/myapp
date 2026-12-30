"use strict";
const { z } = require("zod");
const access = require("./policy");
const transport = require("./transport");
const catalog = require("./catalog");
const inboxByChannel = require("../zaloBot/inbox");
const waitersByChannel = require("../zaloBot/waiters");
const facebookInbox = require("../facebook/inbox");

const query = z.strictObject({
  kind: z.enum(["group", "private"]).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  timeout: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(value => Math.min(300, Number(value)))
    .optional()
});
const unavailable = { status: 503, headers: { "Retry-After": "2" } };

function events(channel, inbox, waiters) {
  const messenger = channel === "facebook";

  async function poll(req, origin, input, signal, setDeadline) {
    const { client, challenge, digest } = await transport.bearer(req, origin, signal);
    signal.throwIfAborted();
    const unauthorized = { status: 401, headers: challenge.headers };
    if (!client) return unauthorized;
    if (!input.success) return { status: 400, body: { error: "invalid_request" } };
    if (client.tool !== (messenger ? "facebook_messages_list" : channel + "_group_send")) return { status: 403 };
    if (messenger && input.data.kind === "group") return { status: 400, body: { error: "invalid_request" } };
    // A group setting must never affect private messages.
    const personal = messenger || input.data.kind === "private";
    const cap = personal && !messenger ? undefined : client.waitTimeoutSeconds;
    const deadline = setDeadline(
      Math.min(input.data.timeout ?? cap ?? 25, cap ?? 300, personal && !messenger ? 30 : 300)
    );
    signal.throwIfAborted();
    const actor = await access.principal(client, client.grant);
    signal.throwIfAborted();
    if (!actor) return { status: 403 };
    const list = messenger
      ? "facebook_messages_list"
      : channel + (personal ? "_private_messages_list" : "_group_messages_list");
    if (!catalog.names(client).includes(list)) return { body: { events: [], nextCursor: null, hasMore: false } };
    let scan;
    try {
      scan = messenger
        ? inbox.events(client, input.data.cursor, signal)
        : inbox.groupEvents(client, input.data.cursor, personal, signal);
    } catch {
      return { status: 400, body: { error: "invalid_cursor" } };
    }
    // OAuth access tokens live for 300 s. Finish a long idle poll while
    // the grant is still valid for the final authorization check. Never
    // extend the grant or keep returning empty pages at the expiry boundary.
    const expires = Math.min(client.grant.accessUntil.getTime(), actor.until);
    const until = Math.min(deadline, expires - Date.now() > 2000 ? expires - 2000 : expires);
    const { page, reason } = await waiters.wait(client, until, signal, scan, personal);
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
    const fresh = await transport.authenticate(digest, origin, req, signal);
    signal.throwIfAborted();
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
      const remaining = deadline + 1000 - Date.now();
      if (remaining <= 0) abort();
      else timer = setTimeout(abort, remaining);
      return deadline;
    };
    // Until we know which registration owns the bearer, budget at most
    // the smallest supported admin setting plus the final-check allowance.
    setDeadline(Math.min(2, input.data?.timeout ?? 2));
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
}
module.exports = {
  ...events("zalo", inboxByChannel, waitersByChannel),
  telegram: events("telegram", inboxByChannel.telegram, waitersByChannel.telegram),
  facebook: events("facebook", facebookInbox, waitersByChannel.facebook)
};
