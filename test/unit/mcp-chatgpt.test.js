"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const relay = require("../../scripts/chatgpt-login.cjs");
const http = require("../../services/adminAssistantTransport");
const keys = require("../../services/jwksCache");
const access = require("../../services/mcp/policy");
const vault = require("../../services/secretCrypto");
const plan = require("../../services/mcp/chatgpt/openai");
const controller = require("../../services/mcp/chatgpt/controller");
const store = require("../../services/mcp/chatgpt/store");
const ops = require("../../services/mcp/chatgpt/operations");
const inbox = require("../../services/mcp/chatgpt/inbox");
const bridge = require("../../services/mcp/chatgpt/bridge");
const peer = require("../../services/mcp/chatgpt/peer");
const status = require("../../services/mcp/chatgpt/status");
const { Client } = require("../../models/Mcp");
const catalog = require("../../services/mcp/catalog");
const worker = require("../../services/mcp/chatgpt/worker");
const origin = "https://owner.example.test";
const user = { _id: "1".repeat(24), role: "admin" };
const channel = {
  id: "mcpc_" + access.nonce(),
  names: ["zalo_private_messages_list", "zalo_private_reply_send", "zalo_private_messages_ack"],
  tool: "zalo_group_send"
};
const customer = { messageRef: "p".repeat(24), text: "Còn mở cửa?", attachments: [], conversationRef: "m".repeat(24) };
const listed = "zalo_private_messages_list";
const scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const context = () => {
  const data = store.clean(store.initial());
  const id = access.nonce();
  data.active = id;
  data.accounts.push({
    id,
    client: "issued",
    access: "mock-access",
    refresh: "mock-refresh",
    expires: Date.now() + 3600000
  });
  data.models = [{ id: "provided-model" }];
  Object.assign(data.settings, { model: data.models[0].id, consent: true });
  const row = { enabled: true };
  const saves = [];
  return {
    owner: user._id,
    guard: async () => user,
    data,
    row,
    signal: new AbortController().signal,
    save: async () => {
      saves.push(structuredClone(data));
    },
    saves
  };
};
test("First sign-in uses isolated public-client PKCE, exact loopback, single browser session and server-held verifier", () => {
  const host = store.initial().host;
  const { pending, url } = plan.begin(host, null, "one", 10);
  const q = new URL(url).searchParams;
  assert.equal(q.get("client_id"), "dynamic_agent_client");
  assert.equal(q.get("resource"), "https://api.openai.com/v1");
  assert.equal(q.get("redirect_uri"), "http://127.0.0.1:1455/auth/callback");
  assert.equal(q.get("scope"), scopes);
  assert.equal(q.get("ext_agent_host_id"), host);
  assert.equal(q.get("code_challenge"), crypto.createHash("sha256").update(pending.verifier).digest("base64url"));
  assert(!url.includes(pending.verifier));
  const input = { state: q.get("state"), code: "fixture", client_id: "issued" };
  const path = "/auth/callback?" + new URLSearchParams(input);
  const redirect = new URL(relay.callback(path + "&untrusted=dropped", origin));
  assert.equal(redirect.search, "?tab=core&coreTab=mcp");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(redirect.hash.slice(9))), input);
  assert.equal(relay.callback(path + "&code=second", origin), undefined);
  assert.equal(relay.callback("//other.example.test" + path, origin), undefined);
  assert.equal(plan.validateReturn(pending, input, "one", undefined, 30), "issued");
  assert.throws(() => plan.validateReturn(pending, input, "one", undefined, 300010), /expired/);
  assert.throws(() => plan.validateReturn(pending, input, "two", undefined, 30), /expired/);
  assert.throws(
    () => plan.validateReturn(pending, { ...input, state: access.nonce() }, "one", undefined, 30),
    /expired/
  );
  const prior = { id: access.nonce(), client: "original" };
  const again = plan.begin(host, prior, "one");
  const params = new URL(again.url).searchParams;
  assert.equal(params.has("agent_name_hint"), false);
  const code = { state: params.get("state"), code: "fixture" };
  assert.equal(plan.validateReturn(again.pending, code, "one", prior), "original");
  assert.throws(() => plan.validateReturn(again.pending, { ...code, client_id: "other" }, "one", prior), /identity/);
});
test("Mock OIDC validates signed identity, nonce, audience, effective consent, rotation and revocation", async t => {
  const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const login = plan.begin(store.initial().host, null, "s");
  const issuer = "https://auth.openai.com";
  const id = jwt.sign({ nonce: login.pending.nonce, sub: "account-a", email: "owner@example.test" }, pair.privateKey, {
    keyid: "test",
    algorithm: "RS256",
    issuer,
    audience: "issued",
    expiresIn: 300
  });
  t.mock.method(keys, "key", async (url, kid) => {
    assert.equal(url, issuer + "/keys");
    assert.equal(kid, "test");
    return pair.publicKey.export({ format: "jwk" });
  });
  let revoked = false;
  const response = json => ({ ok: true, status: 200, json: async () => json });
  t.mock.method(http, "request", async (url, opts) => {
    if (url === issuer + "/.well-known/openid-configuration")
      return response({ issuer, jwks_uri: issuer + "/keys", revocation_endpoint: issuer + "/revoke" });
    const fields = Object.fromEntries(new URLSearchParams(opts.body));
    assert.equal(fields.client_id, "issued");
    assert.equal(fields.client_secret, undefined);
    if (url === issuer + "/revoke") {
      revoked = fields.token === "new-refresh";
      return response({});
    }
    assert.equal(url, issuer + "/api/accounts/oauth/token");
    const token = {
      expires_in: 300,
      token_type: "Bearer",
      access_token: "test-access",
      refresh_token: "test-refresh",
      scope: scopes
    };
    if (fields.grant_type === "refresh_token") {
      assert.equal(fields.refresh_token, "test-refresh");
      return response({ ...token, refresh_token: "new-refresh", access_token: "fresh" });
    }
    assert.equal(fields.code_verifier, login.pending.verifier);
    return response({ ...token, id_token: id });
  });
  const account = await plan.finish(
    login.pending,
    { state: new URL(login.url).searchParams.get("state"), code: "test", client_id: "issued" },
    "s"
  );
  assert.equal(account.subject, "account-a");
  await assert.rejects(plan.verify(id, "wrong", login.pending.nonce), /identity/);
  await assert.rejects(plan.verify(id, "issued", "other"), /identity/);
  await assert.rejects(plan.verify(id, "issued", login.pending.nonce, { subject: "account-b" }), /identity/);
  account.expires = 0;
  let checkpoint;
  assert.deepEqual(
    await plan.authorize(account, async () => {
      checkpoint = account.refresh;
    }),
    { Authorization: "Bearer fresh" }
  );
  assert.equal(checkpoint, "new-refresh");
  assert.equal(await plan.revoke(account), true);
  assert(revoked);
  const weak = plan.credentials({ access_token: "identity", scope: "openid email" });
  assert(weak.disabled && !weak.access);
  await assert.rejects(plan.authorize(weak), /signin/);
});
test("Model selection and streaming accept only visible models and completed assistant text, with no API fallback", async t => {
  const event = {
    type: "response.completed",
    response: {
      status: "completed",
      output: [{ role: "assistant", type: "message", content: [{ type: "output_text", text: "Đã kiểm tra" }] }],
      usage: { total_tokens: 121 }
    }
  };
  const bytes = Buffer.from("data: " + JSON.stringify(event) + "\r\n\r\ndata: [DONE]\n\n");
  const headers = { Authorization: "Bearer authorized" };
  let calls = 0;
  t.mock.method(http, "request", async (url, options) => {
    calls++;
    assert.equal(options.headers.Authorization, headers.Authorization);
    if (url.endsWith("/models"))
      return {
        ok: true,
        json: async () => ({
          models: [
            { slug: "visible", visibility: "list" },
            { slug: "other", visibility: "hidden" }
          ]
        })
      };
    assert.equal(url, "https://api.openai.com/v1/responses");
    const req = JSON.parse(options.body);
    assert.equal(req.store, false);
    assert(req.stream);
    assert.equal(req.tools, undefined);
    return { ok: true, headers: { get: () => "text/event-stream" }, body: Array.from(bytes, b => Buffer.from([b])) };
  });
  assert.deepEqual(await plan.models(headers), [{ id: "visible", label: "visible" }]);
  assert.deepEqual(await plan.respond(headers, "visible", "Review", [{ type: "input_text", text: "?" }]), {
    text: "Đã kiểm tra",
    tokens: 121
  });
  assert.equal(calls, 2);
  await assert.rejects(
    plan.receive([Buffer.from('data: {"type":"response.output_text.delta","delta":"ignore"}\n\n')]),
    /incomplete/
  );
  await assert.rejects(
    plan.receive([bytes, Buffer.from('data: {"type":"error","code":"subscription_sharing_usage_limit_exceeded"}\n\n')]),
    /limit/
  );
  for (const [code, reason] of [
    ["subscription_sharing_user_not_eligible", "ineligible"],
    ["invalid_grant", "signin"],
    ["subscription_sharing_unsupported_capability", "capability"]
  ]) {
    assert.throws(() => plan.rejectProvider(code), new RegExp(reason));
  }
});
test("No key field, arbitrary endpoint or arbitrary tools. Projection and widget omit OAuth credentials", () => {
  const ctx = context(),
    { data, row } = ctx;
  assert.throws(() => controller.parse("begin", { revision: 0, selfHosted: true, apiKey: "test" }));
  assert.throws(() => controller.parse("configure", { revision: 0, settings: { ...data.settings, tools: ["shell"] } }));
  assert.throws(() => controller.parse("__proto__", {}));
  assert.throws(() => store.permit({ role: "user" }));
  assert.deepEqual(
    ops.list.filter(n => !ops.permitted(user, n)),
    []
  );
  assert(ops.select("Kiểm tra VPN và chứng chỉ", ops.list).includes("vpn_health"));
  assert(!ops.select("CI", ["system_health"]).length);
  assert.equal(catalog.bundleTools.includes("chatgpt_exchange"), false);
  assert(catalog.bundleTools.includes("chatgpt_status"));
  data.tasks.push({ expires: Date.now() + 10000, state: "draft", received: "private-message" });
  data.pending = { verifier: "pending-verifier", expires: Date.now() + 10000 };
  const widget = status.summary({ ...row, secret: vault.encrypt(JSON.stringify(data)) }, Date.now());
  assert.equal(widget.pending, 1);
  assert.doesNotMatch(JSON.stringify(widget), /mock-refresh|private-message|pending-verifier|mock-access/);
});
test("Operator reports use selected projections and consume quota before inference, including failures", async t => {
  const ctx = context(),
    { data } = ctx;
  data.settings.day = 1;
  data.settings.tools = ["system_health"];
  t.mock.method(catalog, "read", async (u, c) => ({ ready: c.tool === "system_health", stale: false }));
  t.mock.method(plan, "respond", async (_h, _m, _i, content) => {
    const r = JSON.parse(content[0].text);
    assert.deepEqual(Object.keys(r.report.observations), ["system_health"]);
    assert.equal(ctx.saves[0].usage.today, 1);
    plan.fail("temporary");
  });
  await assert.rejects(ops.analyze(ctx, "sức khỏe"), /temporary/);
  await assert.rejects(ops.analyze(ctx, "sức khỏe"), /budget/);
  assert.equal(data.usage.calls, 1);
  data.settings.consent = false;
  await assert.rejects(ops.ask(ctx, "operator", [], ""), /blocked/);
  assert.equal(store.calendar(Date.parse("2027-01-31T17:00:00Z")), "2027-02-01");
  store.clean(data, Date.now() + store.day);
  assert.equal(data.usage.today, 0);
});
test("Daily report and monitoring deduplicate unchanged observations on Vietnam time", async t => {
  const ctx = context(),
    { data } = ctx;
  Object.assign(data.settings, { watch: true, daily: true, tools: ["system_health"] });
  let ready = true,
    calls = 0;
  t.mock.method(catalog, "read", async () => ({ ready, stale: false }));
  t.mock.method(plan, "respond", async () => ({ text: "report " + ++calls, tokens: 11 }));
  const start = Date.parse("2027-01-01T00:00:00Z");
  assert.equal(ops.due(data, start - 1).daily, false);
  await ops.schedule(ctx, start);
  await ops.schedule(ctx, start + 301000);
  assert.equal(calls, 1);
  ready = false;
  await ops.schedule(ctx, start + 602000);
  assert.equal(calls, 2);
  assert.equal(data.usage.tokens, 22);
  assert(data.report.issues.includes("system_health.readiness"));
});
test("Memory and FAQ are scoped, bounded and expire. Recovered content, secrets, payments and attachments cannot auto-send", () => {
  const { data } = context();
  data.links = [channel];
  const args = { title: customer.text, body: "Mở cửa mỗi ngày.", scope: channel.id, days: 3, faq: true };
  controller.remember(data, args);
  const item = inbox.task(channel, listed, customer, Date.now());
  assert.equal(inbox.exact(data, item).body, args.body);
  assert(!inbox.exact(data, { ...item, files: 1 }));
  assert(!inbox.exact(data, { ...item, received: "Thanh toán" }));
  assert(!inbox.exact(data, { ...item, link: "other" }));
  assert.throws(() => controller.remember(data, args), /sensitive/);
  assert.throws(() => controller.remember(data, { ...args, scope: "private" }), /sensitive/);
  assert.equal(ops.notesFor(data, customer.text).length, 0);
  assert.equal(inbox.task(channel, listed, { ...customer, text: "OTP 123456" }, Date.now()).received, "");
  assert.equal(inbox.attachment({ type: "image", mimeType: "image/png", data: "YQ==" }).type, "input_image");
  assert.equal(
    inbox.attachment({ type: "resource", resource: { mimeType: "application/pdf", blob: "YQ==" } }).type,
    "input_file"
  );
  assert.throws(() => inbox.attachment({ type: "image", mimeType: "image/svg+xml", data: "YQ==" }), /media/);
  store.clean(data, Date.now() + store.day * 4);
  assert.equal(data.notes.length, 0);
});
test("Inbox polling is idempotent, reserves before sending and ACKs only after confirmed sent", async t => {
  const ctx = context(),
    { data } = ctx;
  data.links = [structuredClone(channel)];
  data.settings.mode = "conditional";
  controller.remember(data, { title: customer.text, body: "Có, mời bạn ghé.", scope: channel.id, days: 1, faq: true });
  let sends = 0,
    acks = 0,
    delivery = "queued";
  t.mock.method(bridge, "session", async () => ({
    client: { zalo: { botRef: "bot" }, grant: { revision: "server" } }
  }));
  t.mock.method(Client, "exists", async () => false);
  data.links[0].names.push("zalo_delivery_status");
  t.mock.method(bridge, "call", async (c, l, name, args) => {
    if (name === listed) return { structuredContent: { messages: [customer] } };
    if (name === "zalo_private_reply_preview") return { structuredContent: { decision: "allow" } };
    if (name === "zalo_private_reply_send") {
      assert.equal(c.saves.at(-1).tasks[0].state, "unknown");
      sends++;
      assert.equal(args.replyToMessageRef, customer.messageRef);
      return { structuredContent: { state: "queued", requestId: access.hash("receipt") } };
    }
    if (name === "zalo_delivery_status") return { structuredContent: { state: delivery } };
    assert.equal(name, "zalo_private_messages_ack");
    acks++;
    return { structuredContent: { acknowledged: args.messageRefs } };
  });
  await inbox.tick(ctx);
  await inbox.tick(ctx);
  assert.equal(sends, 1);
  assert.equal(acks, 0);
  delivery = "sent";
  await inbox.tick(ctx);
  await inbox.tick(ctx);
  assert.equal(acks, 1);
  assert.equal(data.tasks[0].received, undefined);
  assert.equal(sends, 1);
});
test("No auto retry on ambiguous send, competing grants and review-only previews fail closed", async t => {
  const ctx = context(),
    { data } = ctx;
  data.links = [structuredClone(channel)];
  data.settings.mode = "conditional";
  controller.remember(data, { title: customer.text, body: "Có, mời bạn ghé.", scope: channel.id, days: 1, faq: true });
  let conflict = true,
    review = true,
    sends = 0;
  t.mock.method(bridge, "session", async () => ({
    client: { zalo: { botRef: "bot" }, grant: { revision: "server" } }
  }));
  t.mock.method(Client, "exists", async () => conflict);
  t.mock.method(bridge, "call", async (c, l, name) => {
    if (name === listed) return { structuredContent: { messages: [customer] } };
    if (name.endsWith("_preview")) return { structuredContent: { decision: review ? "review" : "allow" } };
    sends++;
    throw Error("unknown");
  });
  const item = await inbox.tick(ctx);
  assert.equal(item.reason, "conflict");
  conflict = false;
  await inbox.dispatch(ctx, channel, item, null, true);
  assert.equal(item.state, "draft");
  assert.equal(sends, 0);
  review = false;
  await assert.rejects(inbox.dispatch(ctx, channel, item, null, true), /unknown/);
  assert.equal(item.state, "unknown");
  await inbox.tick(ctx);
  assert.equal(sends, 1);
});
test("Plan limit stops inference. Only the designated peer can claim safe tasks and return drafts", async t => {
  const ctx = context(),
    { data } = ctx;
  const client = { _id: "collaborator", generation: access.nonce() };
  data.links = [structuredClone(channel)];
  data.peer = { id: client._id, version: access.hash(client.generation) };
  Object.assign(data.settings, { inbox: true, mode: "draft", handoff: true });
  let attempts = 0;
  t.mock.method(access, "receipt", async () => {});
  t.mock.method(access, "changed", () => {});
  t.mock.method(bridge, "call", async () => ({ structuredContent: { messages: [customer] } }));
  t.mock.method(plan, "respond", async () => {
    attempts++;
    plan.fail("limit");
  });
  await worker.run(ctx);
  await worker.run(ctx);
  assert.equal(data.state, "limit");
  assert.equal(attempts, 1);
  const now = Date.now();
  const item = data.tasks[0];
  assert.equal(item.assigned, "muse");
  const claim = { action: "claim", key: item.key };
  assert.throws(() => peer.execute(data, { ...client, generation: "x" }, claim, now), /binding/);
  assert.equal(peer.execute(data, client, { action: "list" }, now).tasks.length, 1);
  assert.equal(peer.execute(data, client, claim, now).question, customer.text);
  assert.throws(() => peer.execute(data, client, claim, now), /busy/);
  const result = { action: "return", key: item.key, text: "Please review." };
  assert.throws(() => peer.execute(data, client, result, now + 300001), /expired/);
  assert.equal(peer.execute(data, client, result, now + 200).state, "draft");
  assert.equal(item.assigned, "human");
  assert.throws(() => peer.execute(data, client, result, now + 300), /stale/);
  const solo = context();
  controller.handleError(solo, new plan.Fault("limit"), "worker");
  assert(!solo.row.enabled);
});
