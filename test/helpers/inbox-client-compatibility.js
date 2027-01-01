"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const timers = require("node:timers/promises");

const origin = "https://example.invalid";
const message = { messageRef: "sample", conversationRef: "chat", kind: "private", revision: 1, text: "fixture" };
const event = { ...message, kind: "message" };
const waitPage = (events = []) => Response.json({ events, nextCursor: "after" });

function registerInboxClientCompatibility({ channel, kind, start }) {
  const name = channel + "/" + kind;
  const options = { origin, getAccessToken: async () => "fixture" };

  test(name + " rotates once on wait 401 and stops on replacement", { timeout: 3000 }, async t => {
    const sleeps = t.mock.method(timers, "setTimeout", async () => {});
    const headers = [];
    const tokenReads = [];
    t.mock.method(globalThis, "fetch", async (url, { headers: request }) => {
      assert.equal(url.pathname, "/mcp/" + channel + "/events/wait");
      headers.push(request.Authorization);
      return headers.length === 1 ? new Response(null, { status: 401 }) : new Response(null, { status: 409 });
    });
    await start({
      ...options,
      getAccessToken: async ({ refresh }) => {
        tokenReads.push(refresh);
        return refresh ? "rotated" : "fixture";
      }
    });
    assert.deepEqual(headers, ["Bearer fixture", "Bearer rotated"]);
    assert.deepEqual(tokenReads, [false, true]);
    assert.equal(sleeps.mock.callCount(), 0);
  });

  test(name + " stops on invalid_grant from the token endpoint", { timeout: 3000 }, async t => {
    const sleeps = t.mock.method(timers, "setTimeout", async () => {
      assert.fail("OAuth revocation must stop the listener");
    });
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
    const result = await start({
      ...options,
      getAccessToken: async ({ refresh }) => {
        if (refresh) throw Object.assign(Error("OAuth refresh rejected"), { status: 400, code: "invalid_grant" });
        return "fixture";
      }
    });
    assert.equal(result?.stopped, 401);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(sleeps.mock.callCount(), 0);
  });

  test(name + " backs off after disconnect, 429 and 503", { timeout: 3000 }, async t => {
    const sleeps = t.mock.method(timers, "setTimeout", async () => {});
    const responses = [
      Error("network disconnected"),
      new Response(null, { status: 429, headers: { "Retry-After": "45" } }),
      new Response(null, { status: 503 }),
      new Response(null, { status: 409 })
    ];
    t.mock.method(globalThis, "fetch", async () => {
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    });
    await start(options);
    assert.deepEqual(responses, []);
    assert.deepEqual(
      sleeps.mock.calls.map(call => call.arguments[0]),
      [2000, 45000, 10000]
    );
  });

  test(name + " retries ACK with the same refs after the server committed it", { timeout: 3000 }, async t => {
    const sleeps = t.mock.method(timers, "setTimeout", async () => {});
    const pages = [waitPage([event]), new Response(null, { status: 409 })];
    t.mock.method(globalThis, "fetch", async () => pages.shift());
    const ackRequests = [];
    let handled = 0;
    const refreshes = [];
    let current = "fixture";
    const acknowledged = new Set();

    await start(
      {
        ...options,
        getAccessToken: async ({ refresh }) => {
          refreshes.push(refresh);
          if (refresh) current = "rotated";
          return current;
        }
      },
      async () => handled++,
      async ({ messageRefs }, signal) => {
        assert.ok(signal instanceof AbortSignal);
        ackRequests.push([...messageRefs]);
        if (ackRequests.length === 1) throw Object.assign(Error("Expired SDK bearer"), { code: 401 });
        if (ackRequests.length === 2)
          throw Object.assign(Error("ACK quota"), {
            response: { status: 429, headers: new Headers({ "Retry-After": "47" }) }
          });
        if (ackRequests.length === 3) {
          for (const ref of messageRefs) acknowledged.add(ref);
          throw Object.assign(Error("ACK committed, response lost"), { code: "ECONNRESET" });
        }
        return { acknowledged: messageRefs.filter(ref => acknowledged.has(ref)), rejected: [] };
      }
    );

    assert.equal(handled, 1);
    assert.deepEqual(
      ackRequests,
      Array.from({ length: 4 }, () => [message.messageRef])
    );
    assert.deepEqual(refreshes, [false, true, false]);
    assert.deepEqual(
      sleeps.mock.calls.map(call => call.arguments[0]),
      [47000, 10000]
    );
  });

  test(name + " heartbeats after 30 seconds and stops on processing 403", { timeout: 3000 }, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const worked = Promise.withResolvers();
    const done = Promise.withResolvers();
    const beats = [];
    let waits = 0;
    t.mock.method(globalThis, "fetch", async (url, { headers }) => {
      if (url.pathname.endsWith("/events/wait")) {
        assert.equal(++waits, 1);
        return waitPage([event]);
      }
      beats.push({ path: url.pathname + url.search, headers });
      return new Response(null, { status: 403 });
    });

    const running = start(
      options,
      async signal => {
        worked.resolve(signal);
        await done.promise;
      },
      async () => assert.fail("ACK requires a successful handler")
    );
    const signal = await worked.promise;
    try {
      t.mock.timers.tick(29999);
      assert.equal(beats.length, 0);
      t.mock.timers.tick(1);
      assert.equal((await running)?.stopped, 403);
      assert.equal(signal.aborted, true);
      assert.deepEqual(beats, [
        {
          path: "/mcp/" + channel + "/inbox/status?kind=" + kind,
          headers: { Authorization: "Bearer fixture", Accept: "application/json", "X-MCP-Processing": "1" }
        }
      ]);
    } finally {
      done.resolve();
    }
  });
}

module.exports = { registerInboxClientCompatibility, message, event };
