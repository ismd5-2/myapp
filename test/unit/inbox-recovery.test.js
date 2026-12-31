"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { listener, tokenManager, retryDelay } = require("../../examples/inbox-listener");
const { watchFacebook } = require("../../examples/facebook-agent");
const { watchZaloGroups, watchTelegramGroups } = require("../../examples/zalo-events-wait");
const health = require("../../services/zaloBot/inboxHealth");
const metrics = require("../../services/zaloBot/waitTelemetry");
const inbox = require("../../services/zaloBot/inbox");
const facebook = require("../../services/facebook/inboxWait");
const logger = require("../../services/logger");
const origin = "https://example.invalid";

test("Only sustained disruptions escalate, processing has a hard limit, and revocation is immediate", () => {
  const now = Date.now();
  for (const channel of ["zalo", "telegram", "facebook"]) {
    const client = { _id: "fixture", grant: { refreshUntil: new Date(now + 60000) } };
    const check = (idle, age = 0) => {
      client[channel + "WatchUntil"] = { all: new Date(now - idle * 1000) };
      return health.evaluate(client, channel, now, new Date(now - age * 1000));
    };
    assert.equal(check(90, 90).warning, undefined);
    assert.equal(check(120).warning, "wait_inactive");
    assert.equal(check(0, 180).warning, "oldest_unacked");
    assert.equal(check(299, 299).critical, undefined);
    assert.equal(check(300).critical, "wait_inactive");
    client.inboxHeartbeat = new Date(now - 30000);
    assert.equal(check(240, 240).warning, undefined);
    assert.equal(check(240, 300).critical, "oldest_unacked");
    client.inboxHeartbeat = new Date(now - 80000);
    assert.equal(check(240, 200).warning, "oldest_unacked");
    delete client.grant;
    assert.equal(check(1).critical, "oauth_revoked");
  }
});

test("Read-only targets never enter the pending ACK query", async t => {
  for (const channel of ["zalo", "telegram"]) {
    const mailbox = channel === "zalo" ? inbox : inbox.telegram;
    const read = { readIncoming: true, audience: "guests" };
    const client = { [channel]: { groups: [{ groupRef: "readonly", policy: read }], privatePolicy: read } };
    assert.equal(await mailbox.oldestAckable(client), null);
    const { Event } = channel === "zalo" ? require("../../models/ZaloInbox") : require("../../models/TelegramBot");
    const query = Event.findOne({});
    t.mock.method(query, "lean", async () => null);
    const find = t.mock.method(Event, "findOne", () => query);
    client[channel].groups.push({ groupRef: "allowed", policy: { ...read, ackIncoming: true } });
    await mailbox.oldestAckable(client);
    assert.deepEqual(find.mock.calls[0].arguments[0].$or, [{ kind: "GROUP", target: { $in: ["allowed"] } }]);
  }
  assert.equal(await facebook.oldestAckable({ facebookAck: false }), null);
});

test("Unattributed, mixed-client or interrupted 401 sequences cannot raise a repeated 401", t => {
  const info = t.mock.method(logger, "info", () => {});
  const errors = t.mock.method(logger, "error", () => {});
  const completed = (clientRef, status = 401) =>
    metrics.completed({ clientRef, kind: "private", waitId: "wait" }, status, 1, 0);
  const repeated = () => info.mock.calls.filter(c => c.arguments[0] === "zalo.wait_repeated_401");
  completed();
  completed();
  completed("aaaaaaaaaaaaaaaa");
  completed("bbbbbbbbbbbbbbbb");
  completed("aaaaaaaaaaaaaaaa", 200);
  completed("aaaaaaaaaaaaaaaa");
  assert.equal(repeated().length, 0);
  completed("aaaaaaaaaaaaaaaa");
  assert.equal(repeated().length, 1);
  assert.equal(errors.mock.callCount(), 0);
});

test("Concurrent expiry and late 401s share one OAuth rotation per registration", async () => {
  let current = { access_token: "first", expires_in: 10 };
  let renewals = 0;
  const provider = async ({ refresh }) => {
    if (refresh) {
      renewals++;
      current = { access_token: "next", expires_in: 300 };
    }
    return current;
  };
  const a = tokenManager(provider);
  const b = tokenManager(provider);
  assert.deepEqual(await Promise.all([a(), b(), a()]), ["next", "next", "next"]);
  assert.equal(await b("first"), "next");
  assert.equal(renewals, 1);
  assert.equal(await tokenManager(async () => "other")(), "other");
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map(i => retryDelay(i)),
    [2000, 5000, 10000, 30000, 60000, 60000]
  );
  assert.equal(retryDelay(0, "60"), 60000);
});

test("A long handler sends an authenticated heartbeat and is cancelled at five minutes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const beat = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    beat.resolve({ url, options });
    return Response.json({});
  });
  const agent = listener("telegram", "all", { origin, getAccessToken: async () => "fixture" });
  let stop;
  const run = agent.processPage(signal => {
    stop = signal;
    return new Promise(() => {});
  });
  t.mock.timers.tick(29999);
  assert.equal(fetch.mock.callCount(), 0);
  t.mock.timers.tick(1);
  const { url, options } = await beat.promise;
  assert.equal(url.pathname + url.search, "/mcp/telegram/inbox/status?kind=all");
  assert.equal(options.headers["X-MCP-Processing"], "1");
  assert.equal(options.headers.Authorization, "Bearer fixture");
  t.mock.timers.tick(270000);
  await assert.rejects(run, /processing timed out/);
  assert.ok(stop.aborted);
});

test("Reconnecting after network, quota and 503 failures reconciles pending work from the start", async t => {
  const sleep = t.mock.method(require("node:timers/promises"), "setTimeout", async () => {});
  const pages = [
    Response.json({ nextCursor: "before", events: [] }),
    Error("network"),
    new Response(null, { status: 429, headers: { "Retry-After": "45" } }),
    new Response(null, { status: 503 }),
    Response.json({ nextCursor: "empty", events: [] }),
    new Response(null, { status: 409 })
  ];
  const cursors = [];
  t.mock.method(globalThis, "fetch", async url => {
    cursors.push(url.searchParams.get("cursor"));
    const response = pages.shift();
    if (response instanceof Error) throw response;
    return response;
  });
  let handled = 0;
  await watchZaloGroups({
    origin,
    getAccessToken: async () => "fixture",
    handle: async () => handled++,
    callTool: async (name, args) => {
      if (name.endsWith("_list")) {
        assert.equal(args.cursor, null);
        return { messages: [{ messageRef: "missed" }], nextCursor: "safe" };
      }
      return { acknowledged: ["missed"], rejected: [] };
    }
  });
  assert.deepEqual(cursors, [null, "before", "before", "before", "before", "safe"]);
  assert.equal(handled, 1);
  assert.deepEqual(
    sleep.mock.calls.map(c => c.arguments[0]),
    [2000, 45000, 10000]
  );
});

test("A repeated rejection stops the listener after a single refresh", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  const result = await watchFacebook({
    origin,
    getAccessToken: async ({ refresh }) => {
      calls.push(refresh);
      return "test";
    }
  });
  assert.deepEqual(result, { stopped: 401 });
  assert.deepEqual(calls, [false, true]);
});

for (const watch of [watchZaloGroups, watchTelegramGroups]) {
  test(watch.name + " retries an interrupted ACK without calling the handler twice", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const failed = Promise.withResolvers();
    let attempts = 0,
      handled = 0,
      polls = 0;
    const message = { messageRef: "one" };
    t.mock.method(globalThis, "fetch", async () =>
      ++polls === 3 ? new Response(null, { status: 409 }) : Response.json({ events: [message], nextCursor: "signal" })
    );
    const finished = watch({
      origin,
      getAccessToken: async () => "fixture",
      handle: async () => handled++,
      onError: () => failed.resolve(),
      callTool: async name => {
        if (name.endsWith("_list")) return { messages: [message], nextCursor: "after" };
        if (!attempts++) throw Object.assign(Error("offline"), { code: "ECONNRESET" });
        return { acknowledged: ["one"], rejected: [] };
      }
    });
    await failed.promise;
    await Promise.resolve();
    t.mock.timers.tick(2000);
    await finished;
    assert.equal(handled, 1);
    assert.equal(attempts, 3);
  });
}

test("Messenger renews once, preserves the cursor and stops when another listener takes over", async t => {
  const events = [{ kind: "message", conversationRef: "chat", messageRef: "a", revision: 1 }];
  const replies = [
    new Response(null, { status: 401 }),
    Response.json({ events, nextCursor: "after" }),
    Response.json({ events, nextCursor: "again" }),
    new Response(null, { status: 409 })
  ];
  const cursors = [],
    saved = [];
  t.mock.method(globalThis, "fetch", async url => {
    cursors.push(url.searchParams.get("cursor"));
    return replies.shift();
  });
  let renewals = 0,
    handled = 0;
  const result = await watchFacebook({
    origin,
    getAccessToken: async ({ refresh }) => {
      if (refresh) renewals++;
      return "token" + renewals;
    },
    loadCursor: async () => "before",
    saveCursor: async cursor => saved.push(cursor),
    callTool: async name => {
      assert.equal(name, "facebook_capabilities_get");
      handled++;
      return { structuredContent: { mode: "read", tools: [] } };
    }
  });
  assert.deepEqual(result, { stopped: 409 });
  assert.equal(renewals, 1);
  assert.equal(handled, 1);
  assert.deepEqual(cursors, ["before", "before", "after", "again"]);
  assert.deepEqual(saved, ["after", "again"]);
});
