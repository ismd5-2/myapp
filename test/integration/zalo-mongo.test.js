"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes, createHash } = require("node:crypto");
const mongoose = require("mongoose");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { httpClient, until } = require("../helpers/core-client");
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
      durationHours: 0,
      zaloGroups: [{ groupRef, automatic: true }]
    };
    const client = await q("mcp/clients", registration, 201);
    assert.equal(client.zalo.groups[0].alias, group.alias);
    assert.doesNotMatch(JSON.stringify(client), /raw-GROUP|dummyForTests|testhook/);
    assert.equal(client.zalo.policyVersion, 1);
    // A registration created before the rollout must keep its exact binding and four scopes.
    const legacy = await require("../../services/zaloBot/profiles").bind(user, registration.zaloGroups, {
      legacy: true
    });
    await Registration.updateOne(
      { _id: client.id },
      { $set: { zalo: legacy.snapshot, binding: legacy.binding }, $unset: { zaloVersion: 1, zaloRoutes: 1 } }
    );
    async function connect(client) {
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
      const redirect = await fetch(endpoint + "/oauth/authorize?" + new URLSearchParams(params), {
        redirect: "manual"
      });
      assert.equal(redirect.status, 303);
      const handle = redirect.headers.get("location").split("#mcp-request=")[1];
      const info = await q("mcp/consent/inspect", { request: handle });
      assert.equal(info.client.zalo.groups[0].automatic, true);
      assert.equal(info.client.durationHours, 0);
      const consent = await q("mcp/consent/decide", {
        request: handle,
        accept: true,
        background: true,
        independent: true
      });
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
      // The approving browser and device no longer exist. Inbox and send policy still apply.
      await Registration.updateOne(
        { _id: client.id, "grant.independent": true },
        { $set: { "grant.session": new mongoose.Types.ObjectId(), "grant.device": new mongoose.Types.ObjectId() } }
      ).then(result => assert.equal(result.matchedCount, 1));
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
      return renewed.access_token;
    }
    const wait = (bearer, params = {}, signal = AbortSignal.timeout(5000)) =>
      fetch(endpoint + "/zalo/events/wait?" + new URLSearchParams(params), {
        headers: { Authorization: "Bearer " + bearer },
        signal
      });
    const invalid = await wait(secret());
    assert.equal(invalid.status, 401);
    assert.match(invalid.headers.get("www-authenticate"), /oauth-protected-resource/);
    const legacyToken = await connect(client);
    assert.deepEqual(await (await wait(legacyToken)).json(), { events: [], nextCursor: null, hasMore: false });
    assert.deepEqual((await sdk.listTools()).tools.map(x => x.name).sort(), [
      "zalo_delivery_status",
      "zalo_group_list",
      "zalo_group_preview",
      "zalo_group_send"
    ]);
    const call = (name, args) => sdk.callTool({ name, arguments: args });
    assert.equal((await call("zalo_group_list", {})).structuredContent.groups[0].groupRef, groupRef);
    await assert.rejects(call("zalo_group_messages_list", {}));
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
    await sdk.close();
    // Exercise the new wire schemas, real OAuth and storage against stubbed providers.
    const { Event, Callback, Conversation, Offset } = require("../../models/ZaloInbox");
    const hookService = require("../../services/zaloBot/webhook");
    await Promise.all([Event, Callback, Conversation, Offset].map(m => m.init()));
    await Registration.updateOne({ _id: client.id }, { $set: { requests: [] } });
    const path = "mcp/clients/" + client.id;
    const adminClient = async () => (await q("mcp")).clients.find(row => row.id === client.id);
    const old = await adminClient();
    assert.equal(old.zalo.revision, 0);
    const policy = {
      ...old.zalo.groups[0].policy,
      readIncoming: true,
      rawWebhook: true,
      ackIncoming: true,
      allowReply: true,
      mode: "conditional",
      historyDays: 1
    };
    const groupSettings = { revision: 0, policy, groupRef };
    assert.equal(
      (await q(path + "/zalo-policy", { ...groupSettings, action: "preview", text: "Xin chào" })).result.decision,
      "review"
    );
    assert.ok((await q(path + "/zalo-policy", { ...groupSettings, action: "save" })).reconnect);
    await q(path + "/zalo-policy", { ...groupSettings, action: "save" }, 409);
    const personal = { ...policy, rawWebhook: false, allowInitiate: false, audience: "linked" };
    await q(path + "/zalo-policy", { revision: 1, policy: personal, action: "save" });
    const app = await adminClient();
    assert.equal(app.tools.length, 10);
    assert.equal(app.authorizedUntil, null);
    const bearer = await connect(app);
    assert.deepEqual((await sdk.listTools()).tools.map(x => x.name).sort(), app.tools.sort());
    const saved = await Registration.findById(app.id).select("+grant +binding").lean();
    const inbound = (kind, text, opts = {}) => webhook({ ...message(kind, text), date: Date.now(), ...opts });
    await inbound("GROUP", "Earlier", { date: saved.grant.issuedAt.getTime() - 1 });
    await inbound("GROUP", "Own message", { from: { id: "example", is_bot: false } });
    await inbound("GROUP", "OTP 123456");
    await inbound("GROUP", "Wrong group", { chat: { id: "other", chat_type: "GROUP" } });
    assert.equal(await Event.countDocuments(), 0);
    const invoke = async (name, args = {}) => {
      const response = await call("zalo_" + name, args);
      assert.ok(response.structuredContent, name + " " + JSON.stringify(response.content?.[0]?.text?.slice(0, 60)));
      return response.structuredContent;
    };
    const waiting = () => Registration.exists({ _id: client.id, zaloWait: { $type: "string" } });
    await t.test("wait rejects foreign parameters and releases disconnected and replaced connections", async () => {
      for (const params of [{ timeout: "-1" }, { groupRef }, { cursor: "invalid" }, { access_token: "invalid" }])
        assert.equal((await wait(bearer, params)).status, 400);
      const previous = wait(bearer);
      await until(waiting);
      const controller = new AbortController();
      const current = wait(bearer, {}, controller.signal);
      assert.equal((await previous).status, 409);
      assert.ok(await waiting());
      controller.abort();
      await assert.rejects(current, { name: "AbortError" });
      await until(async () => !(await waiting()));
    });
    const empty = await wait(bearer, { timeout: 1 });
    assert.equal(empty.status, 200);
    assert.match(empty.headers.get("cache-control"), /no-store/);
    const idle = await empty.json();
    assert.deepEqual(idle.events, []);
    assert.equal(idle.hasMore, false);
    await t.test("a token expiring during a wait returns the OAuth challenge", async () => {
      const expires = new Date(Date.now() + 1000);
      await Registration.updateOne({ _id: client.id }, { $set: { "grant.accessUntil": expires } });
      const expiring = wait(bearer);
      await until(waiting);
      assert.equal((await expiring).status, 401);
      await Registration.updateOne({ _id: client.id }, { $set: { "grant.accessUntil": saved.grant.accessUntil } });
    });
    const events = [];
    const original = transport.fetchJSON;
    const sendFake = original.mock;
    transport.agent.mock.mockImplementation(async scope => {
      assert.ok(["webhook", "zalo"].includes(scope));
      return {};
    });
    const dest = "https://events.example.com/chat";
    const register = async body => q(path + "/zalo-webhook", body);
    const initialHook = await register({ action: "save", revision: "new", url: dest, enabled: false });
    sendFake.mockImplementation(async (url, options) => {
      if (url.href !== dest) {
        sent.push(JSON.parse(options.body.toString()));
        return { ok: true, json: async () => ({ ok: true, result: { message_id: secret() } }) };
      }
      const sig = require("node:crypto")
        .createHmac("sha256", initialHook.secret)
        .update(options.headers["X-QuangIT-Timestamp"] + ".")
        .update(options.body)
        .digest("hex");
      assert.equal(options.headers["X-QuangIT-Signature"], "sha256=" + sig);
      const event = JSON.parse(options.body);
      assert.equal(event.eventId, options.headers["X-QuangIT-Event-Id"]);
      events.push(event);
      return { status: events.length === 2 ? 503 : 204 };
    });
    assert.equal((await register({ action: "test", revision: initialHook.revision })).verified, true);
    assert.equal(events[0].eventType, "zalo.webhook.test");
    assert.equal(await Event.countDocuments(), 0);
    await register({ action: "save", revision: initialHook.revision, url: dest, enabled: true });
    const msg = { ...message("GROUP", "Còn món gà không?"), date: Date.now() };
    msg.from.display_name = "An";
    const pendingWait = wait(bearer, { cursor: idle.nextCursor });
    await until(waiting);
    const incoming = await Promise.all([webhook(msg), webhook(msg)]);
    assert.deepEqual(
      incoming.map(r => r.status),
      [200, 200]
    );
    assert.equal(await Event.countDocuments(), 1);
    const signal = await (await pendingWait).json();
    const stored = await Event.findOne().lean();
    assert.deepEqual(signal.events, [{ messageRef: stored._id, groupRef, receivedAt: stored.createdAt.toISOString() }]);
    assert.equal(signal.hasMore, false);
    assert.equal(stored.readAt, undefined);
    assert.equal(stored.acknowledgedAt, undefined);
    assert.equal((await Registration.findById(client.id)).calls, saved.calls);
    assert.deepEqual((await (await wait(bearer)).json()).events, signal.events);
    await hookService.dispatch();
    assert.equal((await Event.findOne()).state, "queued");
    await Event.updateOne({}, { $set: { nextAt: new Date() } });
    await hookService.dispatch();
    assert.equal((await Event.findOne()).state, "delivered");
    assert.deepEqual(events[1], events[2]);
    assert.doesNotMatch(JSON.stringify(events), /raw-GROUP|món|sender|Còn/);
    await inbound("GROUP", "Bàn số hai");
    const firstPage = await invoke("group_messages_list", { cursor: idle.nextCursor, limit: 1 });
    assert.equal(firstPage.hasMore, true);
    const source = firstPage.messages[0];
    assert.equal(source.text, msg.text);
    assert.equal(source.senderName, "An");
    assert.deepEqual(source.rawWebhook, { event_name: "message.text.received", message: msg });
    assert.equal(source.messageRef, events[1].messageRef);
    const second = (await invoke("group_messages_list", { cursor: firstPage.nextCursor })).messages;
    assert.equal(second.length, 1);
    assert.equal(second[0].text, "Bàn số hai");
    await t.test("wait and MCP share cursor scope and recover missed unacknowledged messages", async () => {
      const replay = async cursor => (await (await wait(bearer, { cursor })).json()).events.map(e => e.messageRef);
      assert.deepEqual(await replay(idle.nextCursor), [source.messageRef, second[0].messageRef]);
      assert.deepEqual(await replay(firstPage.nextCursor), [second[0].messageRef]);
      const fromWait = await invoke("group_messages_list", { cursor: signal.nextCursor });
      assert.deepEqual(fromWait.messages, second);
      const filtered = await invoke("group_messages_list", { groupRef });
      assert.equal((await wait(bearer, { cursor: filtered.nextCursor })).status, 400);
      const stale = common.wrap({ ...common.unwrap(signal.nextCursor), expires: Date.now() - 1 });
      assert.equal((await (await wait(bearer, { cursor: stale })).json()).reason, "cursor_expired");
    });
    assert.ok((await call("zalo_group_messages_list", { cursor: firstPage.nextCursor, groupRef })).isError);
    // Even the same owner cannot transfer an event or a cursor to another registration.
    const other = { ...saved, _id: "mcpc_" + secret() };
    const inbox = require("../../services/zaloBot/inbox");
    await assert.rejects(inbox.call(user, other, "zalo_group_messages_list", { cursor: firstPage.nextCursor }));
    const foreign = await inbox.call(
      user,
      other,
      "zalo_group_messages_ack",
      { messageRefs: [source.messageRef] },
      async () => true
    );
    assert.equal(foreign.acknowledged.length, 0);
    assert.equal(foreign.rejected[0].reason, "unavailable");
    await assert.rejects(inbox.lookup(saved, source.messageRef, "GROUP", common.id()));
    // Exhaust the final webhook attempt and recover by walking the durable inbox.
    await Event.updateOne({ _id: second[0].messageRef }, { $set: { attempts: 7 } });
    sendFake.mockImplementationOnce(async () => ({ status: 503 }));
    await hookService.dispatch();
    assert.equal((await Event.findById(second[0].messageRef)).state, "failed");
    const reply = { groupRef, text: "Còn gà ạ", replyToMessageRef: source.messageRef };
    assert.equal((await invoke("group_preview", reply)).reason, "quote_unsupported");
    reply.replyMode = "plain_allowed";
    assert.ok((await call("zalo_group_preview", { ...reply, groupRef: common.id() })).isError);
    assert.equal((await invoke("group_preview", reply)).replyTo.excerpt, msg.text);
    const ticket = await invoke("group_send", { ...reply, eventId: "order" });
    assert.equal(ticket.state, "pending_approval");
    assert.equal((await invoke("group_send", { ...reply, eventId: "order" })).requestId, ticket.requestId);
    assert.ok(
      (await call("zalo_group_send", { ...reply, replyToMessageRef: second[0].messageRef, eventId: "order" })).isError
    );
    const ack = { messageRefs: [source.messageRef, common.id()] };
    const done = await invoke("group_messages_ack", ack);
    assert.deepEqual(done.acknowledged, [source.messageRef]);
    assert.equal(done.rejected.length, 1);
    assert.deepEqual(await invoke("group_messages_ack", ack), done);
    assert.equal((await invoke("group_messages_list")).messages.length, 1);
    assert.equal((await Event.findById(source.messageRef).select("+body")).body, undefined);
    // Resume in another Node process with a new Mongo connection and no in-memory state.
    const restart = await require("node:util").promisify(require("node:child_process").execFile)(
      process.execPath,
      [
        "-e",
        `
      const db=require("mongoose");
      const inbox=require("./services/zaloBot/inbox");
      const {Client}=require("./models/Mcp");
      (async()=>{
        await db.connect(process.env.ZALO_TEST_MONGO_URI||process.env.MONGO_URI,{dbName:process.env.TEST_DB});
        const client=await Client.findOne({zaloVersion:1}).lean();
        for(const cursor of [null,process.env.TEST_CURSOR]){
          const page=await inbox.call({_id:client.owner},client,"zalo_group_messages_list",{cursor});
          require("node:assert/strict").deepEqual(page.messages.map(m=>m.messageRef),[process.env.TEST_REF]);
        }
        await db.disconnect();
        process.stdout.write("recovered");
      })().catch(()=>process.exit(1))
    `
      ],
      {
        env: {
          ...process.env,
          TEST_DB: mongoose.connection.name,
          TEST_CURSOR: firstPage.nextCursor,
          TEST_REF: second[0].messageRef
        },
        timeout: 15000
      }
    );
    assert.equal(restart.stdout, "recovered");
    const pending = await Delivery.findById(ticket.requestId);
    assert.equal(pending.until - pending.createdAt <= 300000, true);
    await send("approve", { requestId: ticket.requestId, digest: pending.hash });
    await worker.deliver(ticket);
    assert.equal((await Delivery.findById(ticket.requestId)).state, "accepted");
    assert.equal(sent.at(-1).chat_id, "raw-GROUP");
    assert.equal((await send("archive", { requestId: ticket.requestId })).text, reply.text);
    await inbound("PRIVATE", "Lời đầu tiên");
    const prompt = await Delivery.findOne({ source: "consent" });
    assert.ok(prompt);
    assert.equal(await Event.countDocuments({ kind: "PRIVATE" }), 0);
    await worker.deliver({ requestId: prompt._id });
    await inbound("PRIVATE", "/ai on");
    await inbound("PRIVATE", "Hỏi riêng");
    const dm = (await invoke("private_messages_list")).messages[0];
    assert.equal(dm?.text, "Hỏi riêng");
    assert.equal(dm.rawWebhook, undefined);
    const afterAck = await (await wait(bearer)).json();
    assert.deepEqual(
      afterAck.events.map(e => e.messageRef),
      [second[0].messageRef]
    );
    assert.ok((await call("zalo_group_preview", { ...reply, replyToMessageRef: dm.messageRef })).isError);
    const settings = { revision: 0, auto: true, links: false, media: false };
    await send("aiSettings", settings);
    assert.equal((await q("mcp")).zaloFlags.auto, true);
    assert.equal((await q("zalo")).aiControls.history.length, 1);
    const privateTicket = await invoke("private_reply_send", {
      eventId: "dm",
      replyMode: "plain_allowed",
      replyToMessageRef: dm.messageRef,
      text: "Chào anh"
    });
    assert.equal(privateTicket.state, "queued");
    await worker.deliver(privateTicket);
    assert.equal((await Delivery.findById(privateTicket.requestId)).state, "accepted");
    assert.equal(sent.at(-1).chat_id, "raw-PRIVATE");
    await inbound("PRIVATE", "/ai off");
    assert.equal((await invoke("private_messages_list")).messages.length, 0);
    const queued = await invoke("group_send", { groupRef, text: "Chào nhóm", eventId: "stopped" });
    assert.equal(queued.state, "queued");
    const stopped = await q(path + "/zalo-policy", { groupRef, revision: 2, action: "stop" });
    assert.equal(stopped.reconnect, false);
    assert.equal((await Delivery.findById(queued.requestId)).state, "cancelled");
    assert.equal((await invoke("group_preview", data)).reason, "stopped");
    const checkpoint = await (await wait(bearer)).json();
    const lastWait = wait(bearer, { timeout: 2, cursor: checkpoint.nextCursor });
    await until(waiting);
    await Registration.updateOne({ _id: client.id }, { $set: { zaloWaitRequests: Array(30).fill(new Date()) } });
    const throttled = await wait(bearer);
    assert.equal(throttled.status, 429);
    assert.ok(await waiting());
    await q(path + "/revoke", {});
    assert.equal((await lastWait).status, 401);
    assert.equal((await wait(bearer)).status, 401);
    assert.equal(await Event.countDocuments({ body: { $exists: true } }), 0);
    const additional = common.id();
    await Target.create({
      _id: additional,
      alias: "Another",
      bot: bot._id,
      owner: user._id,
      kind: "GROUP",
      state: "active",
      chatKey: common.hash("another"),
      revision: common.id()
    });
    await q(path + "/zalo-policy", { action: "save", membership: "add", groupRef: additional, revision: 3 });
    const added = (await adminClient()).zalo.groups.find(g => g.groupRef === additional);
    assert.equal(added.policy.readIncoming, false);
    assert.equal(added.policy.allowInitiate, false);
    await q(path + "/zalo-policy", { action: "save", membership: "remove", groupRef: additional, revision: 4 });
    assert.equal((await adminClient()).zalo.groups.length, 1);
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
    for (const secretValue of [bearer, msg.text, idle.nextCursor])
      assert.equal(JSON.stringify(audit).includes(secretValue), false);
    assert.doesNotMatch(JSON.stringify([audit, await q("zalo")]), /raw-GROUP|dummyForTests|testhook|Nghiệm thu nội bộ/);
  }
);
