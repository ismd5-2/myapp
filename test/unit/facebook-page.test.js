"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { input } = require("../../services/facebook/pageHistory");
const { inspect } = require("../../services/facebook/pageGraph");
const transport = require("../../services/egress/transport");
const adapter = require("../../services/channelApi/facebook");
const facebook = require("../../services/facebook/delegation");
const { handleConversation } = require("../../examples/facebook-agent");

const { events } = require("../../services/facebook/hooks");
const pageInbox = require("../../services/facebook/pageInbox");
const pilot = require("../../services/facebook/pagePilot");
const policy = require("../../services/facebook/agentPolicy");
const { wrap } = require("../../services/zaloBot/common");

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

test("Page inbox, typing and FAQ are separate options with explicit prerequisites", () => {
  const base = { facebookChannel: "page", facebookFeatures: ["context", "pageHistory", "pageInbox"] };
  assert.ok(facebook.valid(base, cfg));
  assert.ok(facebook.granted(base).includes("facebook_page_conversations"));
  assert.ok(!facebook.granted(base).includes("facebook_page_typing"));
  assert.ok(!facebook.valid({ ...base, facebookFeatures: ["context", "pageInbox"] }, cfg));
  const all = [...base.facebookFeatures, "draft", "sources", "handoff", "events", "pageFaq", "pageTyping"];
  const complete = { ...base, facebookReply: true, facebookFeatures: all };
  assert.ok(facebook.valid(complete, cfg));
  assert.ok(!facebook.valid(complete, { ...cfg, appId: null }));
  assert.ok(!facebook.valid({ ...complete, facebookReply: false }, cfg));
  for (const key of ["events", "draft", "sources", "pageInbox", "handoff"])
    assert.ok(!facebook.valid({ ...complete, facebookFeatures: all.filter(k => k !== key) }, cfg));
  assert.equal(pageInbox.syncInput.parse({}).limit, 10);
  for (const n of [1, 15, 27, 1200]) assert.equal(pageInbox.syncInput.parse({ limit: n }).limit, n);
  for (const params of [
    { limit: 0 },
    { limit: null },
    { limit: "5" },
    { limit: 3.5 },
    { pageId: "5555" },
    { url: "other" }
  ])
    assert.equal(pageInbox.syncInput.safeParse(params).success, false);
  assert.equal(pageInbox.query.safeParse({ filter: "readByCustomer" }).success, false);
});

test("Messenger parses only matching Page events and distinguishes receipts, edits and app echoes", () => {
  const peer = "9944",
    timestamp = Date.now();
  const item = { sender: { id: peer }, recipient: { id: cfg.account }, timestamp };
  const echo = {
    sender: item.recipient,
    recipient: item.sender,
    timestamp,
    message: { mid: "m", is_echo: true, app_id: 26390203743090 }
  };
  const messaging = [
    null,
    echo,
    { ...item, message_edit: { mid: "m", text: "Edit", num_edit: 2 } },
    { ...item, read: { watermark: timestamp } },
    { ...item, delivery: { watermark: timestamp, mids: ["out", 5] } },
    { ...item, take_thread_control: { previous_owner_app_id: Number(cfg.appId) } },
    { ...item, read: { watermark: timestamp + 60000 } },
    { ...item, message_edit: { mid: "m", text: "Edit", num_edit: 0 } },
    { ...item, message: echo.message },
    { ...echo, recipient: { id: cfg.account } }
  ];
  const rows = events(
    {
      object: "page",
      entry: [
        { id: "other", messaging },
        { id: cfg.account, messaging }
      ]
    },
    cfg.account
  );
  assert.deepEqual(
    rows.map(r => r.kind),
    ["echo", "edit", "readThrough", "deliveredThrough", "control"]
  );
  assert.equal(rows[0].appId, "26390203743090");
  assert.equal(rows[1].editNumber, 2);
  assert.deepEqual(rows[3].mids, ["out"]);
  assert.equal(rows[4].previous, cfg.appId);
});

test("Only one current, unambiguous and unmodified FAQ question can match", () => {
  const source = { title: "Giờ mở cửa?", text: "8h", until: new Date(Date.now() + 60000).toISOString() };
  const p = { sources: [source], revision: "rev" };
  const ref = policy.sources(p)[0].sourceRef;
  const row = { body: wrap("GIỜ MỞ CỬA?".normalize("NFD")) };
  assert.equal(pilot.exact(row, pilot.answer(p, ref)), true);
  for (const flag of ["recovered", "removed", "acknowledged", "quotePresent", "redactionReason"])
    assert.equal(pilot.exact({ ...row, [flag]: true }, source), false);
  assert.equal(pilot.exact({ body: wrap(source.title + " Other question") }, source), false);
  p.sources.push({ ...source, title: "GIỜ MỞ CỬA?", text: "9h" });
  assert.throws(() => pilot.answer(p, ref));
  assert.throws(() => pilot.answer({ ...p, sources: [{ ...source, until: new Date(0).toISOString() }] }, ref));
});

test("Muse can opt into exact Page FAQ answers with the requested count and no model text", async () => {
  const turn = { messageRef: "m", direction: "inbound", text: "Hours?", revision: 1 };
  const source = { sourceRef: "s", title: turn.text, text: "8 am", until: new Date(Date.now() + 300000).toISOString() };
  const result = await handleConversation({
    conversationRef,
    limit: 32,
    allowPageFaq: true,
    compose: () => assert.fail("No model call expected"),
    callTool: async (name, args) => {
      let value;
      if (name === "facebook_capabilities_get")
        value = {
          channel: "page",
          mode: "auto",
          withinHours: true,
          tools: ["facebook_page_faq_reply", "facebook_page_conversation_messages", "facebook_answer_sources"]
        };
      else if (name === "facebook_conversation_context") value = { ready: true, latestMessageRef: "m", turns: [turn] };
      else if (name === "facebook_answer_sources") value = { sources: [source] };
      else if (name === "facebook_page_conversation_messages") {
        assert.equal(args.limit, 32);
        value = { messages: [turn], partial: false };
      } else if (name === "facebook_page_faq_reply") {
        assert.deepEqual(args, {
          replyToMessageRef: "m",
          expectedRevision: 1,
          sourceRef: "s",
          eventId: "reply-m-1",
          limit: 32
        });
        value = { state: "sent" };
      } else assert.fail(name);
      return { structuredContent: value };
    }
  });
  assert.equal(result.state, "sent");
});
