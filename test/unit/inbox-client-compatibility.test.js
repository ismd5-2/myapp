"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const timers = require("node:timers/promises");
const { watchZaloGroups, watchTelegramGroups } = require("../../examples/zalo-events-wait");
const { watchFacebook } = require("../../examples/facebook-agent");
const { registerInboxClientCompatibility, message, event } = require("../helpers/inbox-client-compatibility");

for (const [channel, watch] of [
  ["zalo", watchZaloGroups],
  ["telegram", watchTelegramGroups]
]) {
  registerInboxClientCompatibility({
    channel,
    kind: "group",
    async start(options, work, ack) {
      try {
        return await watch({
          ...options,
          handle: (_message, _blocks, signal) => work(signal),
          callTool: async (name, args, signal) => {
            if (name === channel + "_group_messages_list") return { messages: [message], nextCursor: "done" };
            assert.equal(name, channel + "_group_messages_ack");
            return ack(args, signal);
          }
        });
      } catch (error) {
        if (error.status === 403) return { stopped: 403 };
        if (error.message.endsWith("(HTTP 401)")) return { stopped: 401 };
        throw error;
      }
    }
  });
}

registerInboxClientCompatibility({
  channel: "facebook",
  kind: "private",
  start(options, work, ack) {
    return watchFacebook({
      ...options,
      async compose(_context, signal) {
        await work(signal);
        return { text: "fixture reply" };
      },
      async callTool(name, args, signal) {
        let structuredContent;
        switch (name) {
          case "facebook_capabilities_get":
            structuredContent = { tools: ["facebook_messages_ack"], mode: "auto" };
            break;
          case "facebook_conversation_context":
            structuredContent = { ready: true, turns: [message], latestMessageRef: message.messageRef };
            break;
          case "facebook_reply_preview":
            structuredContent = { canSend: true };
            break;
          case "facebook_reply_send":
            assert.equal(args.eventId, "reply-sample-1");
            structuredContent = { state: "sent" };
            break;
          case "facebook_messages_ack":
            structuredContent = await ack(args, signal);
            break;
          default:
            assert.fail(name);
        }
        return { structuredContent };
      }
    });
  }
});

test("Zalo and Telegram retain recovery when the first wait after a disconnect expires", { timeout: 3000 }, async t => {
  for (const [channel, watch] of [
    ["zalo", watchZaloGroups],
    ["telegram", watchTelegramGroups]
  ]) {
    await t.test(channel, async t => {
      const deadlines = [];
      const waits = [];
      const reads = [];
      t.mock.method(AbortSignal, "timeout", () => {
        const deadline = new AbortController();
        deadlines.push(deadline);
        return deadline.signal;
      });
      t.mock.method(timers, "setTimeout", async () => {});
      t.mock.method(globalThis, "fetch", async url => {
        waits.push(url.searchParams.get("cursor"));
        switch (waits.length) {
          case 1:
            return Response.json({ events: [], nextCursor: "old" });
          case 2:
            throw Error("network disconnected");
          case 3:
            deadlines.at(-1).abort();
            throw deadlines.at(-1).signal.reason;
          default:
            return new Response(null, { status: 409 });
        }
      });
      await watch({
        origin: "https://example.invalid",
        getAccessToken: async () => "fixture",
        handle: async () => {},
        callTool: async (name, args) => {
          if (name === channel + "_group_messages_list") {
            reads.push(args.cursor);
            return { messages: [message], nextCursor: "safe" };
          }
          assert.deepEqual(args.messageRefs, [message.messageRef]);
          return { acknowledged: args.messageRefs, rejected: [] };
        }
      });
      assert.deepEqual(waits, [null, "old", "old", "safe"]);
      assert.deepEqual(reads, [null]);
    });
  }
});

test("Messenger restores independent cursors and clears only expired feeds", { timeout: 3000 }, async t => {
  const waits = [];
  const saved = [];
  const loads = { private: "private-old", group: "group-old" };
  const reply = { kind: "all", events: [], nextCursors: { private: "private-new", group: "group-new" } };
  const pages = [
    Response.json({ ...reply, reason: "cursor_expired", expiredKinds: ["private"], nextCursors: loads }),
    Response.json({ ...reply, events: [{ ...event, chatType: "group" }] }),
    new Response(null, { status: 409 })
  ];
  t.mock.method(globalThis, "fetch", async url => {
    waits.push(Object.fromEntries(url.searchParams));
    return pages.shift();
  });
  await watchFacebook({
    origin: "https://example.invalid",
    kind: "all",
    getAccessToken: async () => "fixture",
    loadCursor: async () => loads,
    saveCursor: async cursor => saved.push(cursor),
    callTool: async name => {
      assert.equal(name, "facebook_capabilities_get");
      return { structuredContent: { mode: "read", tools: [] } };
    }
  });
  assert.deepEqual(waits, [
    { kind: "all", privateCursor: "private-old", groupCursor: "group-old" },
    { kind: "all", groupCursor: "group-old" },
    { kind: "all", privateCursor: "private-new", groupCursor: "group-new" }
  ]);
  assert.deepEqual(saved, [{ private: null, group: "group-old" }, reply.nextCursors]);
});
