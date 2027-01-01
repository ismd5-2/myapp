"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { input } = require("../../services/facebook/pageHistory");
const { inspect } = require("../../services/facebook/pageGraph");
const transport = require("../../services/egress/transport");
const adapter = require("../../services/channelApi/facebook");
const facebook = require("../../services/facebook/delegation");
const { handleConversation } = require("../../examples/facebook-agent");

const conversationRef = "a".repeat(24);
const cfg = { channel: "page", account: "1234", appId: "5678", token: "not-a-token" };

test("Page history has its own permission, an optional count and no legacy limit", async () => {
  const client = { facebookChannel: "page", facebookFeatures: ["context", "pageHistory"] };
  const tool = "facebook_page_conversation_messages";
  assert.ok(facebook.granted(client).includes(tool));
  assert.ok(!facebook.granted({ ...client, facebookFeatures: ["context"] }).includes(tool));
  assert.ok(!facebook.valid(client, { channel: "personal", session: {} }));
  assert.ok(facebook.valid(client, cfg));
  const args = { conversationRef };
  assert.equal(input.parse(args).limit, 10);
  const plan = params =>
    adapter.plan({ methods: ["pageConversationMessages"], cfg, client }, "pageConversationMessages", params);
  assert.equal((await plan(args)).preview.limit, 10);
  for (const limit of [1, 3, 15, 25, 75, 1234]) assert.equal((await plan({ ...args, limit })).preview.limit, limit);
  for (const limit of [0, -1, 0.3, null, "", false, "7", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(input.safeParse({ ...args, limit }).success, false);
    await assert.rejects(plan({ ...args, limit }), { statusCode: 400 });
  }
  for (const key of ["url", "peer", "psid", "user_id", "access_token", "conversationId", "fields"])
    await assert.rejects(plan({ ...args, [key]: "external" }), { statusCode: 400 });
});

test("Admin does not certify an absent app, missing permission, repeated cursor or stale request", async t => {
  t.mock.method(transport, "agent", async () => null);
  let result = { id: cfg.account, unread_message_count: 0 },
    pages = 0;
  t.mock.method(transport, "fetchJSON", async url => {
    const profile = url.pathname.endsWith("/me");
    if (!profile) pages++;
    return {
      ok: true,
      json: async () =>
        profile ? result : { data: [{ id: "9999", subscribed_fields: ["messages"] }], paging: result.paging }
    };
  });
  const run = guard => inspect(cfg, "getSubscribedApps", guard || (() => true));
  assert.deepEqual(await inspect(cfg, "getPageInbox", () => true), { unread: 0, unseen: null });
  assert.equal((await run()).verified, false);
  result.paging = { next: "https://example.invalid/never-follow", cursors: { after: "repeat" } };
  await assert.rejects(run(), { statusCode: 502 });
  pages = 0;
  await assert.rejects(
    run(() => pages === 0),
    { statusCode: 409 }
  );
  assert.equal(pages, 1);
  result = { error: { code: 200 } };
  await assert.rejects(run(), { statusCode: 403 });
});

test("Page example passes the caller limit through, requires review and stops on partial or outdated context", async () => {
  const turn = { messageRef: "current", text: "hello", revision: 1, direction: "inbound" };
  for (const state of ["normal", "partial", "answered", "edited"]) {
    let composed = false;
    const limit = state === "normal" ? undefined : 25;
    const callTool = async (name, args) => {
      let result;
      if (name === "facebook_capabilities_get")
        result = {
          channel: "page",
          mode: "auto",
          tools: ["facebook_page_conversation_messages", "facebook_reply_draft"]
        };
      else if (name === "facebook_conversation_context")
        result = { turns: [turn], latestMessageRef: turn.messageRef, ready: true };
      else if (name === "facebook_page_conversation_messages") {
        assert.equal(Object.hasOwn(args, "limit"), limit !== undefined);
        assert.equal(args.limit, limit);
        result = {
          partial: state === "partial",
          messages: [
            {
              ...turn,
              ...(state === "answered" && { direction: "outbound" }),
              ...(state === "edited" && { revision: 2 })
            }
          ]
        };
      } else if (name === "facebook_reply_preview") result = { canSend: true };
      else if (name === "facebook_reply_draft") result = { status: "pending" };
      else assert.fail(name);
      return { structuredContent: result };
    };
    const outcome = await handleConversation({
      callTool,
      limit,
      conversationRef,
      compose: async () => {
        composed = true;
        return { text: "Draft" };
      }
    });
    assert.equal(composed, state === "normal");
    assert.equal(outcome.status || outcome.state, state === "normal" ? "pending" : "human");
  }
});
