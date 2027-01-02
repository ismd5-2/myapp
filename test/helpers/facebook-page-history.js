"use strict";
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { Message, Work } = require("../../models/Facebook");
const transport = require("../../services/egress/transport");
const policy = require("../../services/facebook/agentPolicy");
const accounts = require("../../services/facebook/accounts");
const { handleConversation } = require("../../examples/facebook-agent");

module.exports = async function history(
  t,
  { base, q, connect, callback, pageSetup, listTools, callTool, pageInbox = false }
) {
  const page = pageSetup.values.account,
    peer = "55556666";
  const setup = appId =>
    q("mcp/facebook/accounts", { ...pageSetup, values: { ...pageSetup.values, appId } }, appId === "bad" ? 400 : 200);
  await setup("bad");
  await setup("123456");
  const cfg = await accounts.get("page");
  assert.equal(cfg.appId, "123456");
  const register = {
    name: "Muse test",
    redirectUri: callback,
    durationHours: 0,
    tool: "facebook_messages_list",
    facebookChannel: "page",
    facebookReply: true,
    facebookAck: true,
    facebookAttachments: true
  };
  await q("mcp/clients", { ...register, facebookFeatures: ["pageHistory"] }, 400);
  const app = await q(
    "mcp/clients",
    {
      ...register,
      facebookPhotos: pageInbox,
      facebookFeatures: [
        "context",
        "pageHistory",
        "draft",
        "handoff",
        "events",
        ...(pageInbox ? ["sources", "pageInbox", "pageFaq", "pageTyping"] : [])
      ]
    },
    201
  );
  const revision = await policy.save(cfg, "new", { ...policy.defaults, delay: 0, mode: "read" });
  await connect(app);
  const tool = "facebook_page_conversation_messages";
  const tools = (await listTools()).tools;
  assert.equal(tools.find(v => v.name === tool).annotations.readOnlyHint, true);
  const call = async (name, args = {}) => (await callTool("facebook_" + name, args)).structuredContent;
  const start = Date.now();
  const sample = n => ({
    id: "m_" + n,
    created_time: new Date(start + n).toISOString(),
    from: { id: n % 2 ? page : peer },
    to: { data: [{ id: n % 2 ? peer : page }] },
    message: "Message " + n
  });
  const hook = async (events, expected = 200, field = "messaging") => {
    const body = JSON.stringify({ object: "page", entry: [{ id: page, [field]: events }] });
    const digest = createHmac("sha256", cfg.key).update(body).digest("hex");
    const response = await fetch(base + "/api/integrations/facebook/webhook", {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + digest }
    });
    assert.equal(response.status, expected);
  };
  const incoming = n => ({
    sender: { id: peer },
    recipient: { id: page },
    timestamp: start + n,
    message: { mid: sample(n).id, text: sample(n).message }
  });
  if (pageInbox)
    return require("./facebook-page-inbox")(t, {
      page,
      peer,
      app,
      hook,
      cfg,
      start,
      sample,
      incoming,
      q,
      call,
      revision
    });
  const photo = incoming(28);
  delete photo.message.text;
  photo.message.attachments = [{ type: "image", payload: { url: "https://example.fbcdn.net/image.jpg" } }];
  await hook([photo, incoming(30)]);
  const inbox = (await call("messages_list")).messages;
  assert.equal(inbox.length, 2);
  const { conversationRef, messageRef } = inbox[1];
  let data = Array.from({ length: 30 }, (_, i) => sample(30 - i));
  data[2].attachments = { data: [{ image_data: { url: "https://example.fbcdn.net/image.jpg" } }] };
  delete data[2].message;
  let blocked = false,
    lying = false,
    interrupt,
    denied = false,
    repeat = false,
    idsOnly = false;
  const requests = [];
  t.mock.method(transport, "agent", async scope => {
    assert.equal(scope, "facebook");
    return null;
  });
  t.mock.method(transport, "fetchJSON", async (url, opts) => {
    requests.push(url.pathname);
    assert.equal(opts.method, "GET");
    assert.equal(url.hostname, "graph.facebook.com");
    assert.equal(opts.headers.Authorization, "Bearer " + cfg.token);
    assert.ok(!url.href.includes(cfg.token));
    const ok = json => ({ ok: true, json: async () => json });
    if (url.pathname === "/v27.0/" + page + "/conversations") {
      assert.equal(url.searchParams.get("platform"), "messenger");
      assert.equal(url.searchParams.get("user_id"), peer);
      if (idsOnly) return ok({ data: [{ id: "t_1" }] });
      return ok({ data: [{ id: "t_1", participants: { data: [{ id: page }, { id: peer }] } }] });
    }
    if (url.pathname === "/v27.0/t_1") return ok({ id: "t_1", participants: { data: [{ id: page }, { id: peer }] } });
    if (url.pathname === "/v27.0/m_27") return ok(sample(27));
    if (idsOnly && url.pathname === "/v27.0/m_30") return ok({ ...sample(30), created_time: String(start + 30) });
    assert.equal(url.pathname, "/v27.0/t_1/messages");
    if (idsOnly)
      return url.searchParams.get("fields") === "id,created_time"
        ? ok({ data: [{ id: "m_30" }] })
        : { ok: false, status: 400, json: async () => ({ error: { code: 100 } }) };
    const after = url.searchParams.get("after");
    const offset = after ? data.findIndex(item => item.id === after) + 1 : 0;
    if (denied && offset > 0) return { ok: false, status: 400, json: async () => ({ error: { code: 190 } }) };
    if (blocked && offset >= 20) return { ok: false, status: 400, json: async () => ({ error: { code: 100 } }) };
    const batch = data.slice(
      offset,
      Math.min(blocked ? 20 : Infinity, offset + Math.min(8, Number(url.searchParams.get("limit"))))
    );
    if (interrupt) await interrupt();
    return ok({
      data: lying ? [{ ...sample(30), from: { id: "other" } }] : batch,
      ...(offset + batch.length < data.length && {
        paging: {
          next: "https://example.invalid/" + cfg.token,
          cursors: { after: repeat && after ? after : batch.at(-1).id }
        }
      })
    });
  });
  const read = async (params = {}) => (await callTool(tool, { conversationRef, ...params })).structuredContent;
  const api = (action, body, status) => q("mcp/facebook/api/page/" + action, body, status);
  const input = { method: "pageConversationMessages", params: { conversationRef, limit: 15 } };
  const preview = await api("preview", input);
  assert.equal(preview.preview.limit, 15);
  assert.equal(requests.length, 0);
  const confirmed = { ...input, ticket: preview.ticket, confirm: true, confirmMethod: input.method };
  await api("execute", { ...confirmed, params: { conversationRef, limit: 3 } }, 409);
  assert.equal(requests.length, 0);
  const admin = await api("execute", { ...confirmed, ticket: (await api("preview", input)).ticket });
  assert.equal(admin.returnedCount, 15);
  assert.equal(admin.messages.at(-1).messageRef, messageRef);
  const first = await read();
  assert.equal(first.effectiveLimit, 10);
  assert.equal(first.returnedCount, 10);
  assert.equal(first.messages.at(-1).messageRef, messageRef);
  assert.equal(first.messages[0].text, "Message 21");
  assert.equal(first.messages[0].direction, "outbound");
  assert.equal(first.messages.at(-3).attachments, undefined);
  assert.equal(first.partial, false);
  assert.doesNotMatch(JSON.stringify(first), new RegExp([cfg.token, peer, page, "fbcdn", '"t_1"'].join("|")));
  idsOnly = true;
  const single = await read({ limit: 1 });
  assert.equal(single.returnedCount, 1);
  assert.equal(single.messages[0].messageRef, messageRef);
  assert.equal(single.messages[0].sentAt, sample(30).created_time);
  idsOnly = false;
  const recent = await read({ limit: 3, includeAttachments: true });
  assert.equal(recent.messages.length, 3);
  assert.equal(recent.messages[0].attachments[0].attachmentRef, inbox[0].attachments[0].attachmentRef);
  assert.ok(recent.nextCursor);
  data.unshift(sample(31));
  const older = await read({ limit: 7, cursor: recent.nextCursor });
  assert.equal(older.messages.length, 7);
  assert.equal(older.messages.at(-1).text, "Message 27");
  data.shift();
  assert.equal((await read({ limit: 25 })).returnedCount, 25);
  data[3] = { id: "m_27" };
  data.splice(8, 0, data[7]);
  const distinct = await read({ limit: 25 });
  assert.ok(requests.includes("/v27.0/m_27"));
  assert.equal(distinct.returnedCount, 25);
  assert.equal(distinct.messages[0].text, "Message 6");
  data.splice(8, 1);
  data[3] = sample(27);
  denied = true;
  assert.equal(await read({ limit: 25 }), undefined);
  denied = false;
  repeat = true;
  const interrupted = await read({ limit: 25 });
  assert.equal(interrupted.reason, "pagination");
  assert.equal(interrupted.nextCursor, null);
  repeat = false;
  assert.equal((await read({ limit: 15 })).returnedCount, 15);
  blocked = true;
  const partial = await read({ limit: 25 });
  assert.equal(partial.partial, true);
  assert.equal(partial.returnedCount, 20);
  blocked = false;
  const original = data;
  data = data.slice(0, 4);
  assert.deepEqual((await read({ limit: 15 })).messages.length, 4);
  data = [];
  const empty = await read();
  assert.equal(empty.returnedCount, 0);
  assert.equal(empty.partial, false);
  data = original;
  lying = true;
  assert.equal(await read(), undefined);
  lying = false;
  assert.equal(await read({ conversationRef: "0".repeat(24) }), undefined);
  assert.equal(await read({ cursor: "tampered" }), undefined);
  assert.equal(await Message.countDocuments({ acknowledged: false }), 2);
  assert.equal(await Work.countDocuments({}), 0);
  assert.equal((await call("capabilities_get")).mode, "read");
  const saved = await policy.save(cfg, revision, { ...policy.defaults, delay: 0, mode: "auto" });
  assert.equal((await policy.settings(cfg)).mode, "auto");
  assert.equal((await call("capabilities_get")).mode, "review");
  const answer = { replyToMessageRef: messageRef, text: "Reply", eventId: "test-reply" };
  assert.equal(await call("reply_send", answer), undefined);
  await policy.save(cfg, saved, { ...policy.defaults, delay: 0, mode: "review" });
  const draft = await handleConversation({
    conversationRef,
    limit: 2,
    callTool,
    compose: async ({ turns }) => {
      assert.equal(turns.length, 2);
      assert.equal(turns[0].direction, "outbound");
      return { text: answer.text };
    }
  });
  assert.equal(draft.status, "pending");
  assert.equal(await Work.countDocuments({ stage: "pending" }), 1);
  assert.equal(await Message.countDocuments({ requestId: { $exists: true } }), 0);
  const client = await require("../../models/Mcp").Client.findById(app.id).select("+grant +binding").lean();
  const fb = require("../../services/facebook/inbox");
  await fb.ack(client, [inbox[0].messageRef]);
  assert.ok(!(await read()).messages.some(x => x.messageRef === inbox[0].messageRef));
  interrupt = () => fb.ack(client, [messageRef]);
  assert.equal(await read(), undefined);
  await q("mcp/clients/" + app.id + "/revoke", {});
  await assert.rejects(callTool(tool, { conversationRef }));
  assert.ok(requests.length > 0);
};
