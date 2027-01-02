"use strict";
const assert = require("node:assert/strict");
const { until } = require("./core-client");
const { Client } = require("../../models/Mcp");
const { id, wrap, unwrap } = require("../../services/zaloBot/common");
const waits = require("../../services/zaloBot/waiters");
const metrics = require("../../services/zaloBot/waitTelemetry");

module.exports = async function combined(t, { endpoint, bearer, clientId, sendInbound, invoke, channel = "zalo" }) {
  const telegram = channel === "telegram";
  const waiters = telegram ? waits.telegram : waits;
  const telemetry = telegram ? metrics.telegram : metrics;
  const { Event } = telegram ? require("../../models/TelegramBot") : require("../../models/ZaloInbox");
  const combinedField = channel + "AllWait",
    privateField = channel + "PrivateWait",
    groupField = channel + "Wait",
    requests = channel + "WaitRequests",
    watch = channel + "WatchUntil";
  const auth = { Authorization: "Bearer " + bearer };
  const match = { _id: clientId };
  const wait = (params = {}, signal = AbortSignal.timeout(9000)) =>
    fetch(endpoint + "/" + channel + "/events/wait?" + new URLSearchParams({ kind: "all", timeout: 7, ...params }), {
      headers: auth,
      signal
    });
  const status = (kind = "all") => fetch(endpoint + "/" + channel + "/inbox/status?kind=" + kind, { headers: auth });
  const ok = async request => {
    const r = await request;
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control"), /no-store/);
    return r.json();
  };
  const state = () =>
    Client.findById(clientId).select([combinedField, privateField, groupField, requests, watch, "calls"]).lean();
  const active = () => Client.exists({ ...match, [combinedField]: { $type: "string" } });
  const ack = async (kind, ref) => {
    const result = await invoke(kind + "_messages_ack", { messageRefs: [ref] });
    assert.deepEqual(result.acknowledged, [ref]);
  };
  const cursors = page => ({ groupCursor: page.nextCursors.group, privateCursor: page.nextCursors.private });
  const refs = page => page.events.map(event => event.messageRef);

  await t.test("strict channel-specific queries, one claim, disconnect and replacement", async () => {
    for (const params of [
      { cursor: id() },
      { kind: "group", privateCursor: id() },
      { kind: "private", groupCursor: id() },
      { groupCursor: "bad" }
    ])
      assert.equal((await wait(params)).status, 400);
    for (const other of ["facebook", telegram ? "zalo" : "telegram"])
      assert.equal((await fetch(endpoint + "/" + other + "/events/wait?kind=all", { headers: auth })).status, 403);
    assert.equal((await status("bad")).status, 400);
    assert.equal((await fetch(endpoint + "/" + channel + "/inbox/status?kind=all")).status, 401);
    const before = await state();
    const original = wait();
    await until(active);
    const first = await state();
    assert.equal(first[requests].length, (before[requests]?.length ?? 0) + 1);
    assert.equal(first[privateField], undefined);
    assert.equal(first[groupField], undefined);
    assert.ok(first[watch].all instanceof Date);
    const controller = new AbortController();
    const second = wait({}, controller.signal);
    assert.equal((await original).status, 409);
    const replaced = await state();
    assert.ok(replaced[combinedField] && replaced[combinedField] !== first[combinedField]);
    controller.abort();
    await assert.rejects(second, { name: "AbortError" });
    await until(async () => !(await active()));
    const empty = await ok(status());
    assert.equal(empty.hasUnacknowledged, false);
    assert.equal(empty.oldestReceivedAt, null);
    assert.ok(Date.parse(empty.serverTime));
    assert.equal((await state()).calls, before.calls);
    assert.equal((await state())[requests].length, replaced[requests].length);
  });
  await t.test("both legacy waits coexist with all and each committed message wakes both addresses", async () => {
    const personal = wait({ kind: "private" }),
      group = wait({ kind: "group" }),
      all = wait();
    await until(() =>
      Client.exists({
        ...match,
        [privateField]: { $type: "string" },
        [groupField]: { $type: "string" },
        [combinedField]: { $type: "string" }
      })
    );
    const first = await state();
    const notify = t.mock.method(waiters, "notify");
    try {
      await sendInbound("PRIVATE", "Tin riêng");
      const p = await ok(personal),
        a = await ok(all);
      assert.deepEqual(a.events, [{ kind: "private", ...p.events[0] }]);
      assert.ok(p.events[0].conversationRef && !p.events[0].groupRef && !p.events[0].kind);
      assert.equal((await state())[groupField], first[groupField]);
      const both = wait(cursors(a));
      await until(active);
      const second = await state();
      await sendInbound("GROUP", "Tin nhóm");
      const g = await ok(group),
        b = await ok(both);
      assert.deepEqual(b.events, [{ kind: "group", ...g.events[0] }]);
      assert.ok(g.events[0].groupRef && !g.events[0].conversationRef && !g.events[0].kind);
      const addresses = notify.mock.calls.map(c => c.arguments[0]);
      for (const addr of [first[privateField], first[combinedField], first[groupField], second[combinedField]])
        assert.ok(addresses.includes(addr));
    } finally {
      notify.mock.restore();
    }
  });
  await t.test("reconnect before ACK, independent cursor expiry, metadata-only status and ACK isolation", async () => {
    const page = await ok(wait());
    assert.equal(page.kind, "all");
    assert.deepEqual(
      page.events.map(e => e.kind),
      ["private", "group"]
    );
    assert.deepEqual(refs(await ok(wait())), refs(page));
    const [p, g] = page.events;
    for (const item of [p, g]) {
      const probe = await ok(status(item.kind));
      assert.equal(probe.oldestReceivedAt, item.receivedAt);
      assert.deepEqual(Object.keys(probe).sort(), ["hasUnacknowledged", "oldestReceivedAt", "serverTime"]);
      assert.equal((await Event.findById(item.messageRef)).readAt, undefined);
    }
    assert.equal((await ok(status())).oldestReceivedAt, p.receivedAt);
    assert.equal((await wait({ groupCursor: page.nextCursors.private })).status, 400);
    for (const kind of ["private", "group"]) {
      const expired = wrap({ ...unwrap(page.nextCursors[kind]), expires: Date.now() - 1000 });
      const r = await ok(wait({ [kind + "Cursor"]: expired }));
      assert.equal(r.reason, "cursor_expired");
      assert.deepEqual(r.expiredKinds, [kind]);
      assert.deepEqual(r.events, []);
      assert.equal(r.nextCursors[kind === "group" ? "private" : "group"], null);
    }
    await ack("private", p.messageRef);
    assert.deepEqual(refs(await ok(wait())), [g.messageRef]);
    assert.equal((await ok(status("private"))).hasUnacknowledged, false);
    await sendInbound("PRIVATE", "Lần hai");
    await ack("group", g.messageRef);
    const left = await ok(wait());
    assert.deepEqual(
      left.events.map(e => e.kind),
      ["private"]
    );
    await ack("private", left.events[0].messageRef);
    assert.equal((await ok(status())).hasUnacknowledged, false);
  });
  await t.test("5s rescan after a dropped cross-process notification", async () => {
    const pending = wait();
    await until(active);
    const noWake = t.mock.method(waiters, "notify", () => {});
    try {
      await sendInbound("GROUP", "Bù tín hiệu");
      assert.ok(noWake.mock.callCount());
      const page = await ok(pending);
      assert.equal(page.events[0].kind, "group");
      await ack("group", page.events[0].messageRef);
    } finally {
      noWake.mock.restore();
    }
  });
  await t.test("revocation and expiry after claim suppress delivery", async () => {
    const grant = (await Client.findById(clientId).select("+grant").lean()).grant;
    for (const [key, value, restore, code] of [
      ["grant.accessUntil", new Date(Date.now() - 1000), grant.accessUntil, 401],
      [channel + ".privatePolicy.readIncoming", false, true, 403]
    ]) {
      const pending = wait();
      await until(active);
      const address = (await state())[combinedField];
      await Client.updateOne(match, { $set: { [key]: value } });
      const doc = await Event.findOneAndUpdate(
        { client: clientId, kind: "PRIVATE" },
        { $unset: { acknowledgedAt: 1 } }
      );
      waiters.notify(address);
      const result = await pending;
      assert.equal(result.status, code);
      assert.doesNotMatch(await result.text(), /messageRef/);
      await Event.updateOne({ _id: doc._id }, { $set: { acknowledgedAt: doc.acknowledgedAt } });
      await Client.updateOne(match, { $set: { [key]: restore } });
    }
  });
  await t.test("1000 groups and one private, cursor isolation, no partial result on failure", async () => {
    const rows = await Event.find({ client: clientId }).lean();
    const fixture = (kind, position) => {
      const source = rows.find(r => r.kind === kind);
      return {
        _id: id(),
        sourceKey: id(),
        kind,
        position,
        client: clientId,
        owner: source.owner,
        bot: source.bot,
        generation: source.generation,
        target: source.target,
        expires: new Date(Date.now() + 3600000)
      };
    };
    const groups = Array.from({ length: 1000 }, (_, i) => fixture("GROUP", 100 + i));
    const dm = fixture("PRIVATE", 5);
    await Event.insertMany([...groups, dm]);
    const page = await ok(wait());
    assert.deepEqual(refs(page), [dm._id, ...groups.slice(0, 25).map(r => r._id)]);
    assert.deepEqual(page.hasMoreByKind, { private: false, group: true });
    assert.equal(page.hasMore, true);
    const original = Event.find;
    const failure = t.mock.method(Event, "find", function (filter, ...args) {
      if (filter.kind === "GROUP") throw new Error("fixture");
      return original.call(this, filter, ...args);
    });
    try {
      const error = await wait(cursors(page));
      assert.equal(error.status, 503);
      assert.equal(error.headers.get("retry-after"), "2");
      assert.doesNotMatch(await error.text(), /nextCursor|fixture/);
    } finally {
      failure.mock.restore();
    }
    assert.deepEqual(
      refs(await ok(wait(cursors(page)))),
      groups.slice(25, 50).map(r => r._id)
    );
    assert.equal(await active(), null);
    await Client.updateOne(match, { $set: { [channel + "StatusRequests"]: Array(30).fill(new Date()) } });
    const throttled = await status();
    assert.equal(throttled.status, 429);
    assert.equal(throttled.headers.get("retry-after"), "60");
    const log = require("../../services/logger");
    const info = t.mock.method(log, "info", () => {}),
      error = t.mock.method(log, "error", () => {});
    try {
      const past = new Date(Date.now() - 310000);
      await Client.updateOne(match, { $set: { [watch]: { all: past } } });
      await Event.updateOne(
        { _id: dm._id },
        { $set: { createdAt: past } },
        { timestamps: false, overwriteImmutable: true }
      );
      await telemetry.monitor();
      const entry = info.mock.calls.find(c => c.arguments[0] === channel + ".inbox.health")?.arguments[1];
      assert.equal(entry.wait_active, 0);
      assert.ok(entry.oldest_unacked_seconds >= 300);
      assert.deepEqual(
        error.mock.calls.map(c => c.arguments[0]),
        [channel + ".oldest_unacked"]
      );
    } finally {
      info.mock.restore();
      error.mock.restore();
    }
  });
  await t.test("authenticated heartbeat, shared incident delivery, outbox replay and revocation", subtest =>
    require("./inbox-health")(subtest, channel, clientId, endpoint, auth)
  );
};
