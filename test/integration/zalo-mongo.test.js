"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, createHash } = require("node:crypto");
const mongoose = require("mongoose");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { httpClient } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const createApp = require("../../app");
const services = require("../../services");
const { Bot, Target, Inbox, Delivery, Pin, Meter } = require("../../models/Zalo");
const { Policy, Client: Registration } = require("../../models/Mcp");
const worker = require("../../services/zaloBot/worker");
const common = require("../../services/zaloBot/common");
const outbox = require("../../services/zaloBot/outbox");
const transport = require("../../services/egress/transport");
const uri = process.env.ZALO_TEST_MONGO_URI || process.env.MONGO_URI || "";
const secret = () => randomBytes(32).toString("base64url");
const callback = "https://client.example.invalid/zalo";
test(
  "Zalo pairing and an isolated MCP client with real PKCE, manual consent, deduplication and revocation",
  {
    timeout: 60000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_zalo_" + randomBytes(8).toString("hex") });
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false
    });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    let sdk;
    t.after(async () => {
      await sdk?.close();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await new Promise(resolve => server.once("listening", resolve));
    await Promise.all([Bot, Target, Delivery, Inbox, Meter, Pin, Registration, Policy].map(m => m.init()));
    const base = "http://127.0.0.1:" + server.address().port;
    const endpoint = base + "/mcp";
    globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
    const user = await require("../../models/User").create({
      username: "zalo_fixture",
      name: "QIT",
      email: "zalo@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Zalo test" });
    const { request } = await httpClient(base, token);
    await approve(token);
    const q = async (path, body, expected = 200) => {
      const result = await request("/api/admin/core/" + path, body ? "POST" : "GET", body);
      assert.equal(result.status, expected, path + " " + result.status + " " + (result.payload?.message || ""));
      return result.payload?.data;
    };
    const send = async (path, body, status) => q("zalo/" + path, body, status);
    const sent = [];
    t.mock.method(transport, "agent", async scope => {
      assert.equal(scope, "zalo");
      return null;
    });
    t.mock.method(transport, "fetchJSON", async (url, options) => {
      assert.equal(url.hostname, "bot-api.zaloplatforms.com");
      const message = JSON.parse(options.body.toString());
      sent.push(message);
      return { ok: true, json: async () => ({ ok: true, result: { message_id: secret() } }) };
    });
    const bot = await Bot.create({
      _id: common.id(),
      owner: user._id,
      name: "Example",
      origin: base,
      token: common.wrap("18713:dummyForTests"),
      hook: common.wrap("testhook"),
      revision: common.id(),
      active: true,
      groups: true,
      verified: true,
      account: common.hash("example"),
      mcp: true,
      groupRate: 20,
      daily: 10,
      limit: 100
    });
    const webhook = (msg, key = "testhook") =>
      fetch(base + "/api/integrations/zalo/webhook/" + bot._id, {
        method: "POST",
        headers: { "content-type": "application/json", "X-Bot-Api-Secret-Token": key },
        body: JSON.stringify({ event_name: "message.text.received", message: msg })
      });
    const message = (kind, text, from = "sender") => ({
      chat: { id: "raw-" + kind, chat_type: kind },
      from: { id: from, is_bot: false },
      text,
      message_id: secret()
    });
    assert.equal((await webhook(null, "no")).status, 403);
    assert.equal((await webhook(null)).status, 200);
    assert.equal((await webhook(message("GROUP", "conversation"))).status, 200);
    assert.equal(await Inbox.countDocuments(), 0);
    const pin = kind => send("pin", { bot: bot._id, kind, alias: "Team " + kind });
    await send("pin", { bot: bot._id, kind: "GROUP", alias: "Test" }, 409);
    for (const kind of ["PRIVATE", "GROUP"]) {
      const { command } = await pin(kind);
      if (kind === "GROUP") {
        await webhook(message(kind, command, "different"));
        await worker.drain();
        assert.equal(await Target.countDocuments({ kind }), 0);
      }
      const msg = message(kind, command);
      await Promise.all([webhook(msg), webhook(msg)]);
      assert.equal(await Inbox.countDocuments({ state: "queued" }), 1);
      await worker.drain();
      const paired = await Target.findOne({ kind }).lean();
      assert.equal(paired?.state, "paired");
      assert.equal(await Pin.countDocuments(), 0);
      const { requestId } = await send("proof", { target: paired._id });
      await worker.deliver({ requestId });
      const status = await Delivery.findById(requestId).lean();
      assert.equal(status.state, "accepted", status.reason);
      await send("confirm", { target: paired._id, code: sent.at(-1).text.slice(-6) });
      assert.equal((await Target.findById(paired._id)).state, "active");
    }
    assert.equal(sent.length, 2);
    const group = await Target.findOne({ kind: "GROUP" }).lean();
    const groupRef = group._id;
    await Policy.create({
      _id: "mcp",
      revision: secret(),
      enabled: true,
      operations: true,
      operationsRevision: secret()
    });
    const registration = {
      tool: "zalo_group_send",
      redirectUri: callback,
      name: "Zalo fixture",
      zaloGroups: [{ groupRef, automatic: true }]
    };
    const client = await q("mcp/clients", registration, 201);
    assert.equal(client.zalo.groups[0].alias, group.alias);
    assert.doesNotMatch(JSON.stringify(client), /raw-GROUP|dummyForTests|testhook/);
    const verifier = secret(),
      state = secret();
    const params = {
      response_type: "code",
      client_id: client.id,
      redirect_uri: callback,
      scope: client.scope,
      resource: endpoint,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state
    };
    const redirect = await fetch(endpoint + "/oauth/authorize?" + new URLSearchParams(params), { redirect: "manual" });
    assert.equal(redirect.status, 303);
    const handle = redirect.headers.get("location").split("#mcp-request=")[1];
    const info = await q("mcp/consent/inspect", { request: handle });
    assert.equal(info.client.zalo.groups[0].automatic, true);
    const consent = await q("mcp/consent/decide", { request: handle, accept: true });
    const exchange = async body => {
      const response = await fetch(endpoint + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({ ...body, client_id: client.id, resource: endpoint })
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const first = await exchange({
      grant_type: "authorization_code",
      code: new URL(consent.redirect).searchParams.get("code"),
      redirect_uri: callback,
      code_verifier: verifier
    });
    const renewed = await exchange({ grant_type: "refresh_token", refresh_token: first.refresh_token });
    assert.notEqual(renewed.access_token, first.access_token);
    sdk = new Client(
      { name: "quangit-zalo-test", version: "1.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } }, logger: {} }
    );
    await sdk.connect(
      new StreamableHTTPClientTransport(new URL(endpoint), {
        requestInit: { headers: { Authorization: "Bearer " + renewed.access_token } }
      }),
      { timeout: 5000 }
    );
    assert.deepEqual((await sdk.listTools()).tools.map(x => x.name).sort(), [
      "zalo_delivery_status",
      "zalo_group_list",
      "zalo_group_preview",
      "zalo_group_send"
    ]);
    const call = (name, args) => sdk.callTool({ name, arguments: args });
    assert.equal((await call("zalo_group_list", {})).structuredContent.groups[0].groupRef, groupRef);
    const data = { groupRef, text: "Nghiệm thu nội bộ" };
    assert.equal((await call("zalo_group_preview", data)).structuredContent.requiresApproval, true);
    const ask = (eventId, extra = {}) => call("zalo_group_send", { ...data, eventId, ...extra });
    assert.ok((await ask("wrong", { groupRef: common.id() })).isError);
    assert.ok((await ask("unsafe", { text: "password: secret" })).isError);
    const current = async eventId => {
      const res = await ask(eventId);
      assert.equal(res.structuredContent?.state, "pending_approval", JSON.stringify(res));
      const { requestId } = res.structuredContent;
      assert.equal((await ask(eventId)).structuredContent.requestId, requestId);
      const view = await q("zalo");
      const pending = view.pending.find(p => p._id === requestId);
      assert.equal(pending.text, data.text);
      return { requestId, digest: pending.hash };
    };
    const poll = async p => (await call("zalo_delivery_status", { requestId: p.requestId })).structuredContent.state;
    const refused = await current("decline");
    await send("reject", refused);
    assert.equal(await poll(refused), "declined");
    const p = await current("accept");
    assert.equal(sent.length, 2);
    await send("approve", p);
    await send("approve", p, 409);
    await Promise.all([worker.deliver(p), worker.deliver(p)]);
    assert.equal(await poll(p), "accepted");
    assert.deepEqual(sent[2], { chat_id: "raw-GROUP", text: data.text });
    assert.equal(sent.length, 3);
    assert.ok((await ask("accept", { text: "changed" })).isError);
    // Automatic mode still requires evidence from the configured repository.
    t.mock.method(require("../../services/githubRepository"), "current", async () => ({ repositoryId: 123 }));
    const run = {
      _id: new mongoose.Types.ObjectId(),
      sourceNamespace: "github-actions",
      kind: "github.workflow.run",
      metadata: { repositoryId: 123, runId: 987, runAttempt: 1, workflow: ".github/workflows/deploy.yml" },
      status: "success",
      isTerminal: true,
      finishedAt: new Date(),
      stale: false,
      title: "private task title"
    };
    const automatic = { groupRef, templateRef: "deploy_result_v1", variables: { runId: "987" } };
    assert.ok((await call("zalo_group_preview", automatic)).isError);
    await require("../../models/SystemTask").collection.insertOne(run);
    assert.equal((await call("zalo_group_preview", automatic)).structuredContent.requiresApproval, false);
    const accepted = (await call("zalo_group_send", { ...automatic, eventId: "deploy" })).structuredContent;
    assert.equal(accepted.state, "queued");
    await worker.deliver(accepted);
    assert.equal(await poll(accepted), "accepted");
    assert.match(sent[3].text, /Deploy Production #987/);
    assert.doesNotMatch(sent[3].text, /private/);
    const repeat = (await call("zalo_group_send", { ...automatic, eventId: "other-deploy-event" })).structuredContent;
    await worker.deliver(repeat);
    assert.equal(await poll(repeat), "cancelled");
    const unapproved = await current("revoke");
    await send("approve", unapproved);
    await q("mcp/clients/" + client.id + "/revoke", {});
    await worker.deliver(unapproved);
    assert.equal((await Delivery.findById(unapproved.requestId)).state, "cancelled");
    assert.equal(sent.length, 4);
    // Check source filtering, threshold transitions and addon revocation.
    await Target.updateOne(
      { _id: groupRef },
      { $set: { topics: ["security", "addon"], addon: "example", addonVersion: "v1" } }
    );
    for (const active of [false, true, true, false, false])
      await worker.alerts({ topic: "security", active, scope: "server" });
    assert.equal(await Delivery.countDocuments({ source: "alert", topic: "security" }), 2);
    await worker.alerts({
      topic: "addon",
      addon: "example",
      digest: "v1",
      count: 5,
      eventId: secret(),
      proof: { addon: "example", digest: "v1" }
    });
    const cancelled = await Delivery.findOne({ topic: "addon" }).lean();
    await worker.deliver({ requestId: cancelled._id });
    assert.equal((await Delivery.findById(cancelled._id)).state, "cancelled");
    await worker.privateEvent({ owner: user._id, category: "account", titleKey: "shop.orders", ref: "order-1" });
    assert.equal(await Delivery.countDocuments({ source: "personal" }), 0);
    await Target.updateOne({ kind: "PRIVATE" }, { $set: { topics: ["commerce"] } });
    await worker.privateEvent({ owner: user._id, category: "account", titleKey: "shop.orders", ref: "order-1" });
    assert.equal(await Delivery.countDocuments({ source: "personal", target: groupRef }), 0);
    assert.equal(await Delivery.countDocuments({ source: "personal", topic: "commerce" }), 1);
    const row = await outbox.record({
      bot,
      target: group,
      source: "admin",
      eventId: common.id(),
      topic: "text",
      payload: { text: "Unknown result" }
    });
    transport.fetchJSON.mock.mockImplementation(async () => {
      throw new Error("interrupted");
    });
    await worker.deliver(row);
    await worker.deliver(row);
    assert.equal((await Delivery.findById(row.requestId)).state, "unknown");
    const audit = await require("../../models/AuditLog")
      .find({ resource: { $in: ["zalo", "mcp"] } })
      .lean();
    assert.doesNotMatch(JSON.stringify([audit, await q("zalo")]), /raw-GROUP|dummyForTests|testhook|Nghiệm thu nội bộ/);
  }
);
