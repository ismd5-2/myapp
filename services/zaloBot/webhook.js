"use strict";
const { forChannels } = require("./channels");
const { createHmac, randomBytes } = require("node:crypto");
const { isIP } = require("node:net");
const { Client } = require("../../models/Mcp");
const access = require("../mcp/policy");
const { validation, z, id, wrap, unwrap, day, ref } = require("./common");
const inboxByChannel = require("./inbox");
const transport = require("../egress/transport");
const { hostName } = require("../egress/policy");
const signalsByChannel = require("./signals");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Callback, Event } = models;
  const { check, parse } = validation(channel);
  const inbox = select(inboxByChannel);
  const { change } = select(signalsByChannel);
  const at = [0, 30, 120, 600, 3600, 10800, 28800, 72000];
  function endpoint(value, redirect) {
    const url = new URL(value);
    check(
      url.protocol === "https:" &&
        url.href === value &&
        !url.username &&
        !url.password &&
        !url.port &&
        !/[?#\\]/.test(value) &&
        !isIP(url.hostname) &&
        hostName(url.hostname) &&
        url.href !== redirect &&
        !/\/oauth(?:\/|$)/i.test(decodeURIComponent(url.pathname)),
      "invalid",
      400
    );
    return url;
  }
  function packet(event, key, now = Date.now()) {
    const body = Buffer.from(JSON.stringify(event));
    const stamp = String(Math.floor(now / 1000));
    const signature = createHmac("sha256", key)
      .update(stamp + ".")
      .update(body)
      .digest("hex");
    return {
      body,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": body.length,
        "X-QuangIT-Event-Id": event.eventId,
        "X-QuangIT-Timestamp": stamp,
        "X-QuangIT-Signature": "sha256=" + signature
      }
    };
  }
  async function post(hook, client, event, guard) {
    try {
      const url = endpoint(unwrap(hook.url), client.redirectUri);
      const signal = AbortSignal.timeout(5000);
      // Pin the public destination even on installations with no proxy rules.
      const agent =
        (await transport.agent("webhook", true, signal)) || transport.agentFor(true, [null], "webhook", signal);
      if (!(await guard()) || !(await Callback.exists({ _id: client._id, revision: hook.revision })))
        return { cancelled: true };
      const response = await transport.fetchJSON(
        url,
        { method: "POST", signal, ...packet(event, unwrap(hook.secret)) },
        agent
      );
      return { status: response.status, retryAfter: response.headers?.get("retry-after") };
    } catch {
      return { status: 0 };
    }
  }
  function outcome(row, result, now = Date.now()) {
    const { status, retryAfter } = result;
    if (result.cancelled) return { state: "cancelled" };
    const statusCode = status || null;
    if (status >= 200 && status < 300) return { state: "delivered", statusCode };
    if ((!status || [408, 429].includes(status) || status >= 500) && row.attempts < at.length) {
      const wait = /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Math.max(0, Date.parse(retryAfter) - now) || 0;
      const offset = at[row.attempts] * 1000;
      const next =
        Math.max(now + wait, now + 15000, row.createdAt.getTime() + offset) +
        Math.floor(Math.random() * Math.min(offset / 10, 60000));
      if (next < row.createdAt.getTime() + day) return { state: "queued", statusCode, nextAt: new Date(next) };
    }
    return { state: "failed", statusCode };
  }
  async function dispatch() {
    const now = new Date();
    const row = await Event.findOneAndUpdate(
      {
        state: { $in: ["queued", "sending"] },
        nextAt: { $lte: now },
        revokedAt: null,
        acknowledgedAt: null,
        expires: { $gt: now }
      },
      { $set: { state: "sending", nextAt: new Date(Date.now() + 60000) }, $inc: { attempts: 1 } },
      { sort: { nextAt: 1 }, returnDocument: "after" }
    ).lean();
    if (!row) return false;
    const match = { _id: row._id, state: "sending", attempts: row.attempts, revokedAt: null, acknowledgedAt: null };
    const hook = await Callback.findOne({
      _id: row.client,
      owner: row.owner,
      revision: row.endpointRevision,
      enabled: true,
      verified: true
    })
      .select("+url +secret")
      .lean();
    const filter = { _id: row.client, owner: row.owner, generation: row.generation };
    const client = hook && (await inbox.activeClient(access, filter));
    let result = { cancelled: true };
    if (client && inbox.readable(inbox.policyFor(client, row.kind, row.target), row.kind)) {
      if (row.createdAt.getTime() + day <= Date.now() || row.attempts > at.length) result = { status: 0 };
      else {
        const event = {
          eventId: row.eventId,
          eventType: row.eventType,
          occurredAt: row.createdAt.toISOString(),
          [row.kind === "GROUP" ? "groupRef" : "conversationRef"]: row.target,
          messageRef: row._id
        };
        result = await post(
          hook,
          client,
          event,
          async () =>
            (await Event.exists(match)) && (await inbox.activeClient(access, { ...filter, binding: client.binding }))
        );
      }
    }
    const update = outcome(row, result);
    await Event.updateOne(match, { $set: update, ...(!update.nextAt ? { $unset: { nextAt: 1 } } : {}) });
    change(row.owner);
    return true;
  }
  async function drain() {
    // Bound work in each pass and reclaim expired leases on restart.
    for (let i = 0; i < 4; i++) if (!(await dispatch())) break;
  }
  const revision = z.union([ref, z.literal("new")]);
  const schema = z.union([
    z.strictObject({ revision, action: z.enum(["disable", "rotate", "test"]) }),
    z.strictObject({ revision, action: z.literal("save"), url: z.string().max(512), enabled: z.boolean() })
  ]);
  async function handle(req, write) {
    const { user } = req;
    for (const grant of ["mcp.write", channel + ".write", channel + ".messages.read"]) access.requireGrant(user, grant);
    const key = req.params.id;
    check(access.isClient(key));
    const client = await Client.findOne({ _id: key, owner: user._id, tool: channel + "_group_send" }).lean();
    check(client);
    const filter = { _id: key, owner: user._id };
    const hook = await Callback.findOne(filter).select("+url +secret").lean();
    const version = hook?.revision || "new";
    const canManageKey = access.scoped(user, "secrets.write");
    const scope = {
      client: key,
      owner: user._id,
      generation: client.generation,
      revokedAt: null,
      expires: { $gt: new Date() }
    };
    if (!write) {
      const pending = { ...scope, acknowledgedAt: null };
      const [unacknowledged, oldest, lastRead, lastAck, history] = await Promise.all([
        Event.countDocuments(pending),
        Event.findOne(pending).sort({ createdAt: 1 }).select("createdAt").lean(),
        Event.findOne(scope).sort({ readAt: -1 }).select("readAt").lean(),
        Event.findOne(scope).sort({ acknowledgedAt: -1 }).select("acknowledgedAt").lean(),
        Event.find({ ...scope, eventId: { $exists: true } })
          .sort({ updatedAt: -1 })
          .limit(25)
          .select("-_id eventType eventId statusCode state attempts updatedAt nextAt")
          .lean()
      ]);
      return {
        revision: version,
        canManageKey,
        enabled: !!hook?.enabled,
        verified: !!hook?.verified,
        url: hook ? (canManageKey ? unwrap(hook.url) : new URL(unwrap(hook.url)).origin) : null,
        history,
        unacknowledged,
        oldestAt: oldest?.createdAt,
        lastReadAt: lastRead?.readAt,
        lastAckAt: lastAck?.acknowledgedAt
      };
    }
    const args = parse(schema, req.body);
    const { action } = args;
    check(args.revision === version);
    if (action !== "disable") {
      check(
        !client.paused &&
          access.usable(client, await access.policy()) &&
          client[channel + "Version"] === 1 &&
          (client[channel].privatePolicy.readIncoming || client[channel].groups.some(g => g.policy.readIncoming))
      );
      if (action !== "test") access.requireGrant(user, "secrets.write");
    }
    await access.receipt(req, channel + "_webhook", client, "admit", action);
    const patch = { revision: id(), enabled: false };
    let secret;
    if ((action === "save" && !args.enabled) || action === "rotate") {
      if (action === "rotate") check(hook);
      const url = action === "rotate" ? unwrap(hook.url) : args.url;
      try {
        endpoint(url, client.redirectUri);
      } catch {
        check(false, "invalid", 400);
      }
      secret = randomBytes(32).toString("base64url");
      Object.assign(patch, { url: wrap(url), secret: wrap(secret), verified: false });
    } else if (action === "save") {
      check(hook?.verified && unwrap(hook.url) === args.url);
      patch.enabled = true;
    } else if (action === "test") {
      check(hook);
      const result = await post(
        hook,
        client,
        { eventId: id(), eventType: channel + ".webhook.test", occurredAt: new Date().toISOString() },
        async () => Client.exists({ _id: key, generation: client.generation, paused: { $ne: true } })
      );
      const verified = result.status >= 200 && result.status < 300;
      if (verified)
        check((await Callback.updateOne({ ...filter, revision: version }, { $set: { verified: true } })).matchedCount);
      await access.receipt(req, channel + "_webhook", client, verified ? "allow" : "deny", "test", {
        status: result.status || 0
      });
      return { verified };
    } else check(hook);
    if (hook) check((await Callback.updateOne({ ...filter, revision: version }, { $set: patch })).matchedCount);
    else {
      try {
        await Callback.create({ ...filter, ...patch });
      } catch (e) {
        if (e.code !== 11000) throw e;
        check(false);
      }
    }
    if (hook)
      await Event.updateMany(
        { client: key, endpointRevision: version, state: { $in: ["sending", "queued"] } },
        { $set: { state: "cancelled" }, $unset: { nextAt: 1 } }
      );
    change(user._id);
    return { revision: patch.revision, enabled: patch.enabled, secret };
  }
  function router() {
    const r = require("express").Router({ mergeParams: true });
    r.get("/", async (req, res) => res.apiSuccess(await handle(req, false)));
    const secure = fn => (req, res, next) => (req.body?.action === "disable" ? next() : fn(req, res, next));
    r.post(
      "/",
      secure(require("../../middleware/adminAction").requireAction),
      secure(require("../../middleware/recentAuth")),
      require("../../middleware/rateLimit")({ windowMs: 60000, max: 12, scope: "mcp-" + channel + "-hook" }),
      async (req, res) => res.apiSuccess(await handle(req, true))
    );
    return r;
  }
  return { router, dispatch, drain, packet, endpoint, outcome };
});
