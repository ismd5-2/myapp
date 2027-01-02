"use strict";
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { until } = require("./core-client");
const { Client } = require("../../models/Mcp");
const { Message, Consent, Event, Setup } = require("../../models/Facebook");
const accounts = require("../../services/facebook/accounts");
const policy = require("../../services/facebook/agentPolicy");
const inbox = require("../../services/facebook/inbox");
const waiters = require("../../services/zaloBot/waiters").facebook;
const { id, wrap, unwrap } = require("../../services/zaloBot/common");

module.exports = async function combined(t, { endpoint, q, connect, callback, call }) {
  const { slot } = await q("mcp/facebook/accounts", {
    action: "add",
    channel: "personal",
    revision: "new",
    values: {
      label: "Listener",
      account: "765431",
      session: "c_user=765431; xs=" + randomBytes(32).toString("hex"),
      allPeers: true
    }
  });
  const cfg = await accounts.get(slot);
  const base = accounts.path(slot);
  const lease = { run: id(), state: "online", until: new Date(Date.now() + 120000), lease: id() };
  const set = values =>
    Setup.updateOne(
      { _id: accounts.scope() },
      { $set: Object.fromEntries(Object.entries(values).map(([key, v]) => [base + "." + key, v])) }
    );
  await set(lease);
  const app = await q(
    "mcp/clients",
    {
      name: "Listener",
      redirectUri: callback,
      durationHours: 0,
      tool: "facebook_messages_list",
      facebookChannel: slot,
      facebookAck: true,
      facebookFeatures: ["groups", "events"]
    },
    201
  );
  const bearer = await connect(app);
  const where = { _id: app.id };
  const client = await Client.findById(app.id).select("+grant +binding").lean();
  const peer = "654321",
    groupId = "555444";
  const p = { ...policy.defaults, groupIds: [groupId] };
  let revision = await policy.save(cfg, "new", p);
  const deliver = (group, extra = {}) =>
    inbox.ingest(cfg, client, {
      peer: group ? groupId : peer,
      mid: id(),
      text: "untrusted secret text",
      timestamp: Date.now(),
      group,
      mode: "standard",
      ...(group && { sender: peer, addressed: true }),
      ...extra
    });
  const headers = { Authorization: "Bearer " + bearer };
  const wait = (input = {}, signal = AbortSignal.timeout(10000)) =>
    fetch(endpoint + "/facebook/events/wait?" + new URLSearchParams({ kind: "all", timeout: 7, ...input }), {
      headers,
      signal
    });
  const status = (kind = "all") => fetch(endpoint + "/facebook/inbox/status?kind=" + kind, { headers });
  const active = (field = "facebookAllWait") => Client.exists({ ...where, [field]: { $type: "string" } });
  const state = () =>
    Client.findById(app.id)
      .select("facebookWaitRequests facebookPrivateWait facebookWait facebookAllWait calls")
      .lean();
  const ok = async request => {
    const r = await request;
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control"), /no-store/);
    const b = await r.json();
    assert.doesNotMatch(JSON.stringify(b), /untrusted secret text/);
    return b;
  };
  const ack = async ref => assert.deepEqual((await call("messages_ack", { messageRefs: [ref] })).acknowledged, [ref]);
  const refs = page => page.events.map(e => e.messageRef);
  const cursors = page => ({ privateCursor: page.nextCursors.private, groupCursor: page.nextCursors.group });
  await t.test("separate claims, replacement, disconnect, status and strict cursors", async () => {
    assert.equal((await wait({ cursor: id() })).status, 400);
    assert.equal((await wait({ privateCursor: id() })).status, 400);
    assert.equal((await status("other")).status, 400);
    const first = wait();
    await until(() => active());
    const prior = await state();
    assert.equal(prior.facebookWaitRequests.length, 1);
    const stop = new AbortController();
    const second = wait({}, stop.signal);
    assert.equal((await first).status, 409);
    assert.notEqual((await state()).facebookAllWait, prior.facebookAllWait);
    stop.abort();
    await assert.rejects(second, { name: "AbortError" });
    await until(async () => !(await active()));
    assert.equal((await ok(status())).hasUnacknowledged, false);
    assert.equal((await state()).facebookWaitRequests.length, 2);
    assert.equal((await state()).calls, prior.calls);
  });
  await t.test("simultaneous private and group arrivals, legacy shape and no missing Event on reconnect", async () => {
    const legacy = wait({ kind: "private" }),
      group = wait({ kind: "group" }),
      all = wait();
    await until(
      async () => (await active()) && (await active("facebookPrivateWait")) && (await active("facebookWait"))
    );
    await Promise.all([deliver(false), deliver(true)]);
    const legacyPage = await ok(legacy);
    assert.equal(legacyPage.events[0].kind, "message");
    assert.equal(legacyPage.events[0].chatType, undefined);
    assert.match(legacyPage.nextCursor, /^[a-f0-9]{24}$/);
    const g = await ok(group);
    assert.deepEqual(
      g.events.map(e => e.chatType),
      ["group"]
    );
    assert.ok((await ok(all)).events.length);
    await Event.deleteMany({ kind: "message" });
    const page = await ok(wait());
    assert.deepEqual(
      page.events.map(e => [e.kind, e.chatType]),
      [
        ["message", "private"],
        ["message", "group"]
      ]
    );
    assert.deepEqual(refs(await ok(wait())), refs(page));
    assert.equal((await wait({ groupCursor: page.nextCursors.private })).status, 400);
    for (const type of ["private", "group"]) {
      const probe = await ok(status(type));
      assert.deepEqual(Object.keys(probe).sort(), ["hasUnacknowledged", "oldestReceivedAt", "serverTime"]);
      assert.equal(probe.oldestReceivedAt, page.events.find(e => e.chatType === type).receivedAt);
      const expired = wrap({ ...unwrap(page.nextCursors[type]), expires: Date.now() - 1 });
      const result = await ok(wait({ ...cursors(page), [type + "Cursor"]: expired }));
      assert.deepEqual(result.expiredKinds, [type]);
      assert.deepEqual(result.events, []);
      assert.equal(result.reason, "cursor_expired");
      const other = type === "group" ? "private" : "group";
      assert.equal(result.nextCursors[other], page.nextCursors[other]);
    }
    await ack(page.events[0].messageRef);
    assert.equal((await ok(status("private"))).hasUnacknowledged, false);
    assert.deepEqual(refs(await ok(wait())), refs(g));
    await ack(g.events[0].messageRef);
    assert.equal((await ok(status())).hasUnacknowledged, false);
  });
  await t.test("5s rescan after a lost wake, independent edits and durable unacknowledged messages", async () => {
    const monitor = require("../../services/facebook/inboxWait");
    const make = monitor.events;
    const scanned = Promise.withResolvers();
    const hook = t.mock.method(monitor, "events", (...args) => {
      const scan = make(...args);
      return async () => {
        const result = await scan();
        if (!result.events.length) scanned.resolve();
        return result;
      };
    });
    const pending = wait();
    await Promise.race([scanned.promise, pending.then(() => assert.fail("ended before first scan"))]);
    hook.mock.restore();
    const muted = t.mock.method(waiters, "notify", () => {});
    const mid = id();
    try {
      await deliver(false, { mid });
      const page = await ok(pending);
      assert.equal(page.events[0].chatType, "private");
      assert.ok(muted.mock.callCount());
      await deliver(false, { mid, kind: "edit", text: "new text" });
      const amended = await ok(wait(cursors(page)));
      assert.equal(amended.events[0].kind, "edit");
      assert.equal(amended.events[0].revision, 2);
      await ack(page.events[0].messageRef);
    } finally {
      muted.mock.restore();
    }
  });
  await t.test("OAuth expiry during wait", async () => {
    const current = await ok(wait());
    const pending = wait(cursors(current));
    await until(() => active());
    const address = (await state()).facebookAllWait;
    await Client.updateOne(where, { $set: { "grant.accessUntil": new Date(0) } });
    await deliver(true);
    waiters.notify(address);
    const denied = await pending;
    assert.equal(denied.status, 401);
    await Client.updateOne(where, { $set: { "grant.accessUntil": client.grant.accessUntil } });
  });
  await t.test("grant, consent, allowed group and live bridge must still agree after the scan", async () => {
    const access = require("../../services/mcp/policy");
    const receipt = access.receipt;
    const revoke = async (before, after) => {
      const hook = t.mock.method(access, "receipt", async (...args) => {
        await receipt(...args);
        if (args[3] === "allow") await before();
      });
      try {
        const r = await wait({ kind: "group" });
        assert.equal(r.status, 403);
        assert.doesNotMatch(await r.text(), /messageRef|nextCursor/);
      } finally {
        hook.mock.restore();
        await after();
      }
    };
    const grant = features => Client.updateOne(where, { $set: { facebookFeatures: features } });
    await revoke(
      () => grant(["events"]),
      () => grant(client.facebookFeatures)
    );
    const contact = inbox.contactId(client, groupId, "group");
    const enable = value => Consent.updateOne({ _id: contact }, { $set: { enabled: value } });
    await revoke(
      () => enable(false),
      () => enable(true)
    );
    const groups = async groupIds => {
      revision = await policy.save(cfg, revision, { ...p, groupIds });
    };
    await revoke(
      () => groups([]),
      () => groups(p.groupIds)
    );
    await revoke(
      () => set({ state: "stopped" }),
      () => set(lease)
    );
    await groups([]);
    assert.equal((await ok(status("group"))).hasUnacknowledged, false);
    await groups([groupId]);
    assert.equal((await ok(status("group"))).hasUnacknowledged, true);
  });
  await t.test("group flood cannot hide private messages or advance cursors on partial failure", async () => {
    await Event.deleteMany({});
    const sample = await Message.findOne({ group: true, acknowledged: false }).lean();
    const { _id, ...data } = sample;
    await Message.insertMany(Array.from({ length: 1000 }, () => ({ ...data, source: id(), messageRef: id() })));
    await deliver(false);
    const first = await ok(wait());
    assert.deepEqual(first.hasMoreByKind, { private: false, group: true });
    assert.equal(first.events.length, 26);
    assert.equal(first.events[0].chatType, "private");
    const aggregate = Message.aggregate;
    const failure = t.mock.method(Message, "aggregate", function (pipeline, ...args) {
      if (pipeline[0].$match.group === true) throw Error("fixture");
      return aggregate.call(this, pipeline, ...args);
    });
    try {
      const r = await wait(cursors(first));
      assert.equal(r.status, 503);
      assert.doesNotMatch(await r.text(), /fixture|nextCursor/);
    } finally {
      failure.mock.restore();
    }
    const again = await ok(wait(cursors(first)));
    assert.equal(again.events.length, 25);
    assert.deepEqual(
      refs(again).filter(ref => refs(first).includes(ref)),
      []
    );
    assert.equal(await active(), null);
    await Client.updateOne(where, { $set: { facebookStatusRequests: Array(30).fill(new Date()) } });
    assert.equal((await status()).status, 429);
    const log = require("../../services/logger");
    const info = t.mock.method(log, "info", () => {}),
      error = t.mock.method(log, "error", () => {});
    try {
      const past = new Date(Date.now() - 310000);
      await Client.updateOne(where, { $set: { facebookWatchUntil: { all: past } } });
      await Message.updateOne({ _id }, { $set: { receivedAt: past } });
      await require("../../services/zaloBot/waitTelemetry").facebook.monitor();
      const entry = info.mock.calls.find(c => c.arguments[0] === "facebook.inbox.health").arguments[1];
      assert.equal(entry.wait_active, 0);
      assert.ok(entry.oldest_unacked_seconds >= 300);
      assert.deepEqual(
        error.mock.calls.map(c => c.arguments[0]),
        ["facebook.oldest_unacked"]
      );
    } finally {
      info.mock.restore();
      error.mock.restore();
    }
  });
  await t.test("authenticated heartbeat, shared incident delivery, outbox replay and revocation", subtest =>
    require("./inbox-health")(subtest, "facebook", app.id, endpoint, headers)
  );
};
