"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const policy = require("../../services/facebook/agentPolicy");
const facebook = require("../../services/facebook/delegation");
const { handleConversation } = require("../../examples/facebook-agent");

test("Messenger grants keep publishing separate from inbox access and enforce prerequisites", () => {
  const content = { facebookFeatures: ["posts", "reports"] };
  assert.equal(facebook.valid(content, { session: {} }), true);
  assert.deepEqual(facebook.granted(content).sort(), ["facebook_daily_summary", "facebook_post_draft"]);
  for (const flags of [["posts", "context"], ["draft"], ["transcribe"], ["groupSend"], ["read"]])
    assert.equal(facebook.valid({ facebookFeatures: flags }, { session: {} }), false);
  for (const lang of ["vi", "en"]) {
    const m = require("../../locales")(lang).mcp;
    for (const name of Object.keys(facebook.scopes)) assert.ok(m[name] && m[name + "Hint"], name);
    for (const flag of policy.features) assert.ok(m["fbGrant_" + flag], flag);
  }
});
test("Messenger policy masks prices and refuses secrets, expired sources and unsupported commands", () => {
  assert.equal(policy.classify("Giá 120000 đồng").intent, "price");
  assert.doesNotMatch(policy.classify("Giá 120000 đồng").text, /120000/);
  assert.equal(policy.classify("Đơn 123456, OTP 000000"), null);
  assert.equal(policy.classify("/nhanvien").intent, "human");
  assert.notEqual(policy.classify("/helpme")?.intent, "support");
  const current = {
    ...policy.defaults,
    revision: "ABC",
    sources: [{ title: "Old", text: "old", until: new Date(0).toISOString() }]
  };
  assert.deepEqual(policy.sources(current), []);
  assert.throws(() => policy.evidence(current, { facebookFeatures: ["sources"] }, { intent: "price" }, "not-valid"));
  assert.ok(policy.hours({ start: 21, end: 6 }, Date.UTC(2026, 1, 1, 16)));
  assert.equal(policy.hours({ start: 21, end: 6 }, Date.UTC(2026, 1, 1, 8)), false);
});
test("MCP agent combines consecutive questions and only drafts against the newest revision", async () => {
  const turns = [1, 2, 3].map(n => ({ messageRef: String(n), text: "Question " + n, revision: n, kind: "private" }));
  let requests = 0;
  const callTool = async (name, input) => {
    let structuredContent;
    if (name === "facebook_capabilities_get") structuredContent = { tools: ["facebook_reply_draft"], mode: "review" };
    else if (name === "facebook_conversation_context")
      structuredContent = { ready: true, turns, latestMessageRef: "3" };
    else if (name === "facebook_reply_preview") {
      assert.equal(input.replyToMessageRef, "3");
      structuredContent = { canSend: false };
    } else if (name === "facebook_reply_draft") {
      requests++;
      assert.equal(input.expectedRevision, 3);
      assert.equal(input.eventId, "reply-3-3");
      structuredContent = { status: "pending" };
    } else assert.fail(name);
    return { structuredContent };
  };
  const out = await handleConversation({
    callTool,
    conversationRef: "chat",
    compose: async ctx => {
      assert.deepEqual(ctx.turns, turns);
      return { text: "One answer", replyToMessageRef: "injected" };
    }
  });
  assert.equal(requests, 1);
  assert.equal(out.status, "pending");
});
