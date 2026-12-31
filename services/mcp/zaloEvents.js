"use strict";
const { randomUUID } = require("node:crypto");
const metrics = require("../zaloBot/waitTelemetry");
const { z } = require("zod");
const access = require("./policy");
const transport = require("./transport");
const catalog = require("./catalog");
const inboxByChannel = require("../zaloBot/inbox");
const waitersByChannel = require("../zaloBot/waiters");
const facebookInbox = require("../facebook/inbox");
const messengerWait = require("../facebook/inboxWait");

const query = z.strictObject({
  kind: z.enum(["group", "private"]).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  timeout: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(value => Math.min(300, Number(value)))
    .optional()
});
const allQuery = z.strictObject({
  kind: z.literal("all"),
  privateCursor: query.shape.cursor,
  groupCursor: query.shape.cursor,
  timeout: query.shape.timeout
});
const statusQuery = z.strictObject({ kind: z.enum(["group", "private", "all"]) });
const botQuery = z.union([query, allQuery]);
const unavailable = { status: 503, headers: { "Retry-After": "2" } };

function events(channel, inbox, waiters) {
  const messenger = channel === "facebook";

  const zalo = channel === "zalo";
  const telemetry = zalo ? metrics : metrics[channel];
  async function poll(req, origin, input, signal, setDeadline, probe, trace) {
    const { client, challenge, digest } = await transport.bearer(req, origin, signal);
    signal.throwIfAborted();
    const unauthorized = { status: 401, headers: challenge.headers };
    if (!client) return unauthorized;
    if (!input.success) return { status: 400, body: { error: "invalid_request" } };
    if (client.tool !== (messenger ? "facebook_messages_list" : channel + "_group_send")) return { status: 403 };
    const kind = input.data.kind ?? (messenger ? "private" : "group");
    // Fanpages have never supported group waits. Keep their old rejection.
    if (messenger && kind === "group" && !probe && messengerWait.isPage(client))
      return { status: 400, body: { error: "invalid_request" } };
    const all = kind === "all";
    const personal = kind === "private";
    const cap = personal && !messenger ? undefined : client.waitTimeoutSeconds;
    const seconds = Math.min(
      input.data.timeout ?? (all ? 25 : (cap ?? 25)),
      cap ?? 300,
      all || (personal && !messenger) ? 30 : 300
    );
    const deadline = setDeadline(probe ? 3 : seconds);
    signal.throwIfAborted();
    const actor = await access.principal(client, client.grant);
    signal.throwIfAborted();
    if (!actor) return { status: 403 };
    const lists = messenger
      ? all
        ? ["facebook_messages_list", "facebook_group_messages_list"]
        : [personal ? "facebook_messages_list" : "facebook_group_messages_list"]
      : (all ? ["private", "group"] : [kind]).map(k => channel + "_" + k + "_messages_list");
    const permitted = current => {
      const names = catalog.names(current);
      return !(messenger && !personal && messengerWait.isPage(current)) && lists.every(name => names.includes(name));
    };
    const insufficient = () => ({
      status: 403,
      body: { error: "insufficient_scope", requiredScopes: lists.map(name => catalog.scopes[name]) }
    });
    if (!permitted(client)) {
      const reason = "insufficient_scope";
      if (all || probe || (messenger && !personal)) return insufficient();
      const body = { events: [], nextCursor: null, hasMore: false };
      return { headers: { "Retry-After": "60" }, body: { ...body, reason } };
    }
    trace.clientRef = access.clientRef(client._id);
    const initial = messenger && (await messengerWait.context(client));
    if (messenger && !initial) return unavailable;
    let page, reason;
    if (probe) {
      if (!(await waiters.reserveStatus(client, signal))) reason = "quota";
      else page = await (messenger ? messengerWait : inbox).status(client, kind, signal);
    } else {
      let scan;
      try {
        if (messenger)
          scan = personal
            ? inbox.events(client, input.data.cursor, signal)
            : messengerWait.events(client, input.data, signal);
        else if (all) scan = inbox.allEvents(client, input.data, signal);
        else scan = inbox.groupEvents(client, input.data.cursor, personal, signal);
      } catch {
        return { status: 400, body: { error: "invalid_cursor" } };
      }
      // Allow for final authorization before token expiry.
      const expires = Math.min(client.grant.accessUntil.getTime(), actor.until);
      const until = Math.min(deadline, expires - Date.now() > 2000 ? expires - 2000 : expires);
      const result = await waiters.wait(client, until, signal, scan, kind, trace.waitId);
      page = result.page;
      reason = result.reason;
      trace.wakeReason = result.wakeReason ?? reason;
    }
    signal.throwIfAborted();
    if (reason === "drain") return unavailable;
    // Keep idle timeouts out of tool activity. Audit disclosure before the
    // final authorization check, without logging query strings or event IDs.
    const record = async (decision, reason) => {
      if (page?.events?.length || page?.hasUnacknowledged)
        await access.receipt(req, "request", client, decision, reason, {
          method: channel + (probe ? ".inbox.status" : ".events.wait")
        });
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
    if (!zalo && !permitted(fresh)) {
      await record("deny", "revoked");
      return insufficient();
    }
    if (
      fresh.binding !== client.binding ||
      (!messenger && fresh[channel]?.revision !== client[channel]?.revision) ||
      (zalo && !permitted(fresh)) ||
      !(await access.principal(fresh, fresh.grant))
    ) {
      await record("deny", "revoked");
      return { status: 403 };
    }
    if (messenger) {
      if (probe && page.hasUnacknowledged) page = await messengerWait.status(fresh, kind, signal);
      if (!(await messengerWait.allowed(fresh, initial, page, signal))) {
        await record("deny", "revoked");
        return { status: 403 };
      }
    }
    if (fresh.grant.accessUntil <= new Date()) {
      await record("deny", "revoked");
      return unauthorized;
    }
    if (probe && req.get("X-MCP-Processing") === "1") await waiters.heartbeat(fresh, signal);
    return { body: page };
  }

  async function serve(req, res, origin, probe) {
    const started = Date.now();
    const input = (probe ? statusQuery : botQuery).safeParse(req.query);
    const trace = {
      requestId: (req.mcpRequestId = randomUUID()),
      waitId: probe ? null : randomUUID(),
      kind: input.success ? (input.data.kind ?? (messenger ? "private" : "group")) : "invalid"
    };
    let httpStatus = 503,
      count = 0;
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
      } = await Promise.race([stopped.promise, poll(req, origin, input, controller.signal, setDeadline, probe, trace)]);
      httpStatus = status;
      count = body?.events?.length ?? 0;
      trace.wakeReason = body?.reason || body?.error || trace.wakeReason;

      if (res.destroyed || res.headersSent) return;
      if (headers) res.set(headers);
      res.status(status);
      return body ? res.json(body) : res.end();
    } catch {
      if (!res.destroyed && !res.headersSent)
        res.set(unavailable.headers).status(503).json({ error: "temporarily_unavailable" });
    } finally {
      clearTimeout(timer);
      res.off("close", abort);
      if (!controller.signal.aborted) controller.abort();
      telemetry.completed(trace, res.destroyed ? 499 : httpStatus, Date.now() - started, count);
    }
  }
  return {
    wait: (req, res, origin) => serve(req, res, origin, false),
    status: (req, res, origin) => serve(req, res, origin, true)
  };
}
module.exports = {
  ...events("zalo", inboxByChannel, waitersByChannel),
  telegram: events("telegram", inboxByChannel.telegram, waitersByChannel.telegram),
  facebook: events("facebook", facebookInbox, waitersByChannel.facebook)
};
