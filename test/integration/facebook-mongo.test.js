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
const { Consent, Message, Nonce } = require("../../models/Facebook");
const { Policy, Client: Registration } = require("../../models/Mcp");
const worker = require("../../services/facebook/worker");
const { createHmac } = require("node:crypto");

const transport = require("../../services/egress/transport");
const uri = process.env.MONGO_URI || "";
const secret = () => randomBytes(32).toString("base64url");
const callback = "https://client.example.invalid/facebook";
for (const managed of [false, true, "multiple", "combined", "history", "pageInbox"])
  test(
    "Messenger Page + personal bridge with signed hooks, OAuth, consent, scoped replies and revocation · " +
      (managed === "pageInbox"
        ? "Page inbox, staff handoff, photo approval and FAQ"
        : managed === "history"
          ? "Page history and draft review"
          : managed === "combined"
            ? "combined listener"
            : managed === "multiple"
              ? "isolated accounts and managed processes"
              : managed
                ? "Admin"
                : "host"),
    {
      timeout: managed === true ? 180000 : 60000,
      skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
    },
    async t => {
      await mongoose.connect(uri, { dbName: "app_ci_facebook_" + randomBytes(8).toString("hex") });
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
      await Promise.all([Message, Consent, Nonce, Registration, Policy].map(m => m.init()));
      const base = "http://127.0.0.1:" + server.address().port;
      const endpoint = base + "/mcp";
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
      const user = await require("../../models/User").create({
        username: "facebook_fixture",
        name: "QIT",
        email: "facebook@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Facebook test" });
      const { request } = await httpClient(base, token);
      await approve(token);
      const q = async (path, body, expected = 200) => {
        const result = await request("/api/admin/core/" + path, body ? "POST" : "GET", body);
        assert.equal(result.status, expected, path + " " + result.status + " " + (result.payload?.message || ""));
        return result.payload?.data;
      };
      await Policy.create({
        _id: "mcp",
        revision: secret(),
        enabled: true,
        operations: true,
        operationsRevision: secret()
      });
      let bearer;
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
        assert.equal(info.client.facebookChannel, client.facebookChannel);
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
        bearer = renewed.access_token;
        sdk = new Client(
          { name: "quangit-facebook-test", version: "1.0.0" },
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
      const settings = {
        FB_MESSENGER_OWNER_ID: String(user._id),
        FB_PAGE_ID: "44445555",
        FB_PAGE_ACCESS_TOKEN: secret(),
        FB_PAGE_APP_SECRET: secret(),
        FB_PAGE_VERIFY_TOKEN: secret(),
        FB_MCP_EVENT_URL: "https://events.example.com/incoming",
        FB_MCP_EVENT_SECRET: secret(),
        FB_PERSONAL_ID: "9999988888",
        FB_PERSONAL_BRIDGE_SECRET: secret()
      };
      const setup = () => q("mcp").then(r => r.facebookSetup);
      const manage = (data, status = 200) => q("mcp/facebook/accounts", data, status);
      const values = {
        account: settings.FB_PAGE_ID,
        token: settings.FB_PAGE_ACCESS_TOKEN,
        verify: settings.FB_PAGE_VERIFY_TOKEN,
        appSecret: settings.FB_PAGE_APP_SECRET,
        notify: { url: settings.FB_MCP_EVENT_URL, key: settings.FB_MCP_EVENT_SECRET }
      };
      const pageSetup = { action: "save", channel: "page", revision: "new", values };
      if (managed === "history" || managed === "pageInbox")
        return require("../helpers/facebook-page-history")(t, {
          pageInbox: managed === "pageInbox",
          base,
          q,
          connect,
          callback,
          pageSetup,
          callTool: (name, args) => sdk.callTool({ name, arguments: args }),
          listTools: () => sdk.listTools()
        });
      if (managed === "combined")
        return require("../helpers/facebook-combined-wait")(t, {
          endpoint,
          q,
          connect,
          callback,
          call: async (name, args = {}) =>
            (await sdk.callTool({ name: "facebook_" + name, arguments: args })).structuredContent
        });
      if (managed === "multiple") {
        const supervisor = require("../../services/facebook/supervisor");
        try {
          await signInCoverage(q, t);
          await multiple({
            q,
            t,
            base,
            values,
            connect: async registration => {
              await sdk?.close();
              await connect(registration);
            },
            call: async (name, args = {}) => (await sdk.callTool({ name, arguments: args })).structuredContent
          });
        } finally {
          await supervisor.stop();
        }
        return;
      }
      if (!managed) {
        Object.assign(process.env, settings);
        assert.equal((await setup()).external, true);
        await manage(pageSetup, 403);
      } else {
        assert.equal((await setup()).revision, "new");
        await manage({ ...pageSetup, values: { ...values, cookies: "never" } }, 400);
        await manage({ ...pageSetup, values: { ...values, appSecret: values.verify } }, 400);
        await manage({ ...pageSetup, values: { ...values, notify: { url: "http://localhost/", key: secret() } } }, 400);
        await manage(pageSetup);
        await manage(pageSetup, 409);
        const revision = (await setup()).revision;
        const personal = {
          action: "save",
          channel: "personal",
          revision,
          values: { account: settings.FB_PERSONAL_ID, bridgeSecret: settings.FB_PERSONAL_BRIDGE_SECRET }
        };
        await manage({ ...personal, values: { ...personal.values, bridgeSecret: values.token } }, 400);
        await manage(personal);
        const other = await require("../../models/User").create({
          username: "other_facebook",
          email: "other_fb@example.invalid",
          name: "Other",
          passwordHash: "unused",
          role: "admin"
        });
        const session = await services.auth.createSession(other, { ip: "127.0.0.1", get: () => "Other admin" });
        const { request: foreign } = await httpClient(base, session.token);
        await approve(session.token);
        assert.equal((await foreign("/api/admin/core/mcp", "GET")).payload.data.facebookSetup, null);
        assert.equal(
          (
            await foreign("/api/admin/core/mcp/facebook/accounts", "POST", {
              action: "remove",
              channel: "page",
              revision: (await setup()).revision
            })
          ).status,
          403
        );
        const raw = await require("../../models/Facebook").Setup.collection.findOne({});
        assert.ok(raw.page.sealed && raw.personal.sealed);
        const hidden = await require("../../models/Facebook").Setup.findOne({}).lean();
        assert.equal(hidden.page.sealed, undefined);
        const audit = await require("../../models/AuditLog").find({ action: "mcp.facebook_save" }).lean();
        assert.ok(audit.length >= 2);
        const sample = JSON.stringify([raw, await q("mcp"), audit]);
        for (const value of Object.values(settings).slice(1)) assert.equal(sample.includes(value), false);
      }
      t.after(() => {
        for (const k of Object.keys(settings)) delete process.env[k];
      });
      const root = base + "/api/integrations/facebook/";
      const verify = root + "webhook?hub.mode=subscribe&hub.challenge=0012&hub.verify_token=";
      assert.equal((await fetch(verify + "wrong")).status, 403);
      assert.equal(await (await fetch(verify + settings.FB_PAGE_VERIFY_TOKEN)).text(), "0012");
      const sent = [],
        notices = [];
      t.mock.method(transport, "agent", async scope => ({ scope }));
      t.mock.method(transport, "fetchJSON", async (url, opts, agent) => {
        if (String(url) === settings.FB_MCP_EVENT_URL) {
          assert.equal(agent.scope, "webhook");
          const headers = opts.headers;
          const digest = createHmac("sha256", settings.FB_MCP_EVENT_SECRET)
            .update(headers["X-QuangIT-Timestamp"] + ".")
            .update(opts.body)
            .digest("hex");
          assert.equal(headers["X-QuangIT-Signature"], "sha256=" + digest);
          notices.push(JSON.parse(opts.body));
          return { status: 204 };
        }
        assert.equal(agent.scope, "facebook");
        assert.equal(String(url), "https://graph.facebook.com/v27.0/44445555/messages");
        assert.equal(opts.headers.Authorization, "Bearer " + settings.FB_PAGE_ACCESS_TOKEN);
        if (opts.headers["content-type"].startsWith("multipart/form-data;")) {
          sent.push(opts.body);
          return { ok: true, json: async () => ({ recipient_id: "22223333", message_id: secret() }) };
        }
        const payload = JSON.parse(opts.body);
        sent.push(payload);
        return { ok: true, json: async () => ({ recipient_id: payload.recipient.id, message_id: secret() }) };
      });
      const create = (channel, extra = {}, status = 201) =>
        q(
          "mcp/clients",
          {
            name: "Messenger",
            redirectUri: callback,
            durationHours: 0,
            tool: "facebook_messages_list",
            facebookChannel: channel,
            ...extra
          },
          status
        );
      await create("page", { facebookRecent: true }, 400);
      await create("personal", { facebookAttachments: true }, 400);
      await create("personal", { facebookFeatures: ["context", "pageHistory"] }, 400);
      await create("page", { facebookPhotos: true }, 400);
      const app = await create("page", {
        facebookConversations: true,
        facebookAck: true,
        facebookReply: true,
        facebookNotify: true,
        ...(managed && { facebookAttachments: true, facebookPhotos: true })
      });
      await create("page", {}, 409);
      if (managed) {
        await manage({ ...pageSetup, revision: (await setup()).revision }, 409);
        const info = (await setup()).channels[0];
        assert.ok(info.verifiedAt);
        assert.equal(info.lastSeenAt, null);
      }
      const enabled = ["context", "events", "draft", "handoff", "sources", "health", "reports"];
      if (managed) await create("personal", { facebookFeatures: ["transcribe"] }, 400);
      const personal = await create("personal", {
        facebookReply: true,
        ...(managed && { facebookFeatures: enabled, facebookAck: true })
      });
      assert.deepEqual((await q("mcp")).facebookChannels, ["page", "personal"]);
      assert.doesNotMatch(JSON.stringify(app), new RegExp(settings.FB_PAGE_ACCESS_TOKEN + "|44445555"));
      await connect(app);
      const call = async (name, args = {}) =>
        (await sdk.callTool({ name: "facebook_" + name, arguments: args })).structuredContent;
      assert.deepEqual((await sdk.listTools()).tools.map(x => x.name).sort(), [
        ...(managed ? ["facebook_attachment_read"] : []),
        "facebook_conversation_messages",
        "facebook_conversations_list",
        "facebook_delivery_status",
        "facebook_inbox_summary",
        "facebook_messages_ack",
        "facebook_messages_list",
        ...(managed ? ["facebook_photo_upload"] : []),
        "facebook_reply_preview",
        "facebook_reply_send"
      ]);
      const signed = (path, key, packet, bad = false) => {
        const body = JSON.stringify(packet, null, 1);
        const mac = createHmac("sha256", key).update(body).digest("hex");
        return fetch(root + path, {
          method: "POST",
          body: bad ? body + " " : body,
          headers: {
            "content-type": "application/json",
            [path === "webhook" ? "X-Hub-Signature-256" : "X-Bridge-Signature-256"]: "sha256=" + mac
          }
        });
      };
      const peer = "22223333",
        page = settings.FB_PAGE_ID;
      let time = Date.now();
      const message = (text, mid = secret()) => ({
        sender: { id: peer },
        recipient: { id: page },
        timestamp: ++time,
        message: { mid, text }
      });
      const pagePost = (messaging, bad) =>
        signed("webhook", settings.FB_PAGE_APP_SECRET, { object: "page", entry: [{ id: page, messaging }] }, bad);
      assert.equal((await pagePost([message("/ai on")], true)).status, 403);
      const opt = message("/ai on"),
        ready = message("Chào bạn"),
        second = message("Bạn có thể hỗ trợ?");
      assert.equal((await pagePost([ready, second, message("OTP 123456")])).status, 200);
      await pagePost([ready, second]);
      const next = await call("messages_list", { limit: 1 });
      assert.equal(next.messages[0].text, "Chào bạn");
      assert.doesNotMatch(JSON.stringify(next), new RegExp(peer + "|" + page));
      const ref = next.messages[0].messageRef;
      // Exercise the extra reads on the text client. The managed client shares its minute quota with media.
      if (!managed) {
        const grouped = await call("conversations_list");
        assert.equal(grouped.conversations.length, 1);
        const conversationRef = next.messages[0].conversationRef;
        assert.equal(grouped.conversations[0].conversationRef, conversationRef);
        assert.equal(grouped.conversations[0].messages, 2);
        assert.deepEqual(await call("inbox_summary"), {
          channel: "page",
          conversations: 1,
          messages: 2,
          withoutReply: 2,
          canSend: true,
          canAcknowledge: true
        });
        assert.deepEqual(await call("conversation_messages", { conversationRef, limit: 1 }), next);
        assert.deepEqual((await call("conversation_messages", { conversationRef: "0".repeat(24) })).messages, []);
      }
      const more = await call("messages_list", { cursor: next.nextCursor });
      assert.equal(more.messages.length, 1);
      assert.equal(more.nextCursor, null);
      await worker.drain();
      assert.equal(notices.length, 1);
      assert.equal(notices[0].eventType, "facebook.page.message.received");
      assert.deepEqual(Object.keys(notices[0]).sort(), ["eventId", "eventType", "messageRef", "occurredAt"]);
      assert.doesNotMatch(JSON.stringify(notices), /Chào bạn|22223333|44445555/);
      const args = { replyToMessageRef: ref, text: "Xin chào" };
      assert.equal((await call("reply_preview", args)).canSend, true);
      assert.equal(sent.length, 0);
      const send = { ...args, eventId: "first" };
      const [a, b] = await Promise.all([call("reply_send", send), call("reply_send", send)]);
      assert.equal(a.state, "queued");
      assert.deepEqual(a, b);
      assert.equal(await call("reply_send", { ...send, eventId: "another" }), undefined);
      const db = await Message.find().lean();
      assert.doesNotMatch(JSON.stringify(db), /Chào bạn|Xin chào|22223333/);
      await Promise.all([worker.drain(), worker.drain()]);
      assert.deepEqual(sent, [{ recipient: { id: peer }, messaging_type: "RESPONSE", message: { text: send.text } }]);
      assert.equal((await call("delivery_status", { requestId: a.requestId })).state, "sent");
      assert.deepEqual((await call("messages_ack", { messageRefs: [ref] })).acknowledged, [ref]);
      assert.equal((await Message.findOne({ messageRef: ref })).body, undefined);
      if (!managed) assert.equal((await call("inbox_summary")).messages, 1);
      const pending = { ...send, eventId: "second", replyToMessageRef: more.messages[0].messageRef };
      assert.equal((await call("reply_send", pending)).state, "queued");
      await pagePost([message("/ai off"), opt, ready]);
      await worker.drain();
      assert.equal(sent.length, 1);
      assert.equal((await call("messages_list")).messages.length, 0);
      if (managed) await pageMedia({ t, sdk, endpoint, bearer, sent, call, message, pagePost, peer, clientId: app.id });
      else {
        assert.equal((await call("inbox_summary")).messages, 0);
        assert.deepEqual((await call("conversations_list")).conversations, []);
      }
      await sdk.close();
      await connect(personal);
      const relay = data => signed("bridge", settings.FB_PERSONAL_BRIDGE_SECRET, data);
      const packet = (action, extra = {}) => ({
        account: settings.FB_PERSONAL_ID,
        nonce: randomBytes(16).toString("hex"),
        at: Date.now(),
        action,
        ...extra
      });
      const receive = text => packet("receive", { mode: "e2ee", peer, mid: secret(), timestamp: Date.now(), text });
      assert.equal((await relay({ ...receive(""), kind: "human" })).status, 204);
      const on = receive("OTP 123456");
      assert.equal((await relay(on)).status, 204);
      assert.equal((await relay(on)).status, 409);
      const hello = receive("Tin cá nhân");
      hello.timestamp = Math.max(hello.timestamp, on.timestamp + 1);
      assert.equal((await relay(hello)).status, 204);
      const list = await call("messages_list");
      assert.equal(list.messages[0].text, "Tin cá nhân");
      assert.equal(await call("reply_preview", args), undefined);
      const agent = async (action, values, ref, expected) =>
        q(
          "mcp/facebook/agent",
          { slot: "personal", revision: (await setup()).revision, action, values, ref },
          expected
        );
      if (managed) {
        const capabilities = await call("capabilities_get");
        assert.equal(capabilities.mode, "review");
        const pending = await agent("view");
        assert.equal(pending.wait, 25);
        const { revision: previous, ...policy } = pending.policy;
        const settings = {
          ...policy,
          delay: 0,
          mode: "auto",
          sources: [{ title: "FAQ", text: "Hỗ trợ trực tuyến", until: new Date(Date.now() + 60000).toISOString() }]
        };
        const saved = await agent("save", { previous, settings, wait: 30 });
        assert.equal(saved.policy.mode, "auto");
        assert.equal((await call("answer_sources")).sources.length, 1);
        const wait = await fetch(endpoint + "/facebook/events/wait?timeout=2", {
          headers: { Authorization: "Bearer " + bearer }
        });
        assert.equal(wait.status, 200);
        const { events } = await wait.json();
        assert.equal(events[0].messageRef, list.messages[0].messageRef);
        assert.doesNotMatch(JSON.stringify(events), /Tin cá nhân/);
        assert.equal((await call("message_get", { messageRef: events[0].messageRef })).revision, 1);
      }
      const queued = await call("reply_send", { ...send, replyToMessageRef: list.messages[0].messageRef });
      assert.equal(queued.state, "queued");
      const take = async mode => (await (await relay(packet("claim", { mode }))).json()).job;
      assert.equal(await take("standard"), null);
      const job = await take("e2ee");
      assert.equal(job.peer, peer);
      assert.equal(job.mid, hello.mid);
      assert.equal(await take("e2ee"), null);
      assert.equal((await relay(packet("receipt", { requestId: job.requestId, state: "unknown" }))).status, 204);
      assert.equal((await call("delivery_status", { requestId: job.requestId })).state, "unknown");
      if (managed) {
        const note = receive("Giá 150000 đồng");
        assert.equal((await relay({ ...note, quote: hello.mid })).status, 204);
        const m = (await call("messages_list")).messages.at(-1);
        assert.equal(m.intent, "price");
        assert.equal(m.quotedMessageRef, list.messages[0].messageRef);
        assert.doesNotMatch(m.text, /150000/);
        const { conversationRef, messageRef } = m;
        const draft = {
          replyToMessageRef: messageRef,
          expectedRevision: 1,
          sourceRef: (await call("answer_sources")).sources[0].sourceRef,
          text: "Bản nháp",
          eventId: "review-1"
        };
        const work = await call("reply_draft", draft);
        assert.equal(work.status, "pending");
        assert.equal((await agent("view")).drafts[0].ref, work.draftRef);
        await relay({ ...receive("Cần hỗ trợ"), mid: note.mid, kind: "edit" });
        assert.equal((await agent("view")).drafts.length, 0);
        assert.equal(await call("reply_draft", draft), undefined);
        const ctx = await call("conversation_context", { conversationRef });
        assert.equal(ctx.turns.at(-1).revision, 2);
        assert.equal(ctx.ready, true);
        await call("handoff_request", { conversationRef });
        assert.equal((await call("conversation_state", { conversationRef })).human, true);
        assert.equal(await call("reply_draft", { ...draft, expectedRevision: 2 }), undefined);
        await agent("resume", undefined, conversationRef);
        const next = await call("reply_draft", { ...draft, expectedRevision: 2, eventId: "review-2" });
        await agent("approve", undefined, next.draftRef);
        const claimed = await take("e2ee");
        assert.equal(claimed.mid, note.mid);
        assert.equal(await take("e2ee"), null);
        await relay(packet("receipt", { requestId: claimed.requestId, state: "sent", providerId: "provider-1" }));
        await relay({ ...receive(""), mid: "provider-1", kind: "read" });
        assert.ok((await call("delivery_status", { requestId: claimed.requestId })).readAt);
        await relay({ ...receive(""), mid: note.mid, kind: "unsend" });
        assert.equal(await call("message_get", { messageRef }), undefined);
        const summary = await call("daily_summary");
        assert.equal(summary.sent, 1);
        assert.equal(summary.auto, 0);
        assert.equal(summary.firstReplies, 1);
        assert.equal(typeof summary.meanFirstReplySeconds, "number");
        assert.equal(summary.waitingOver15Minutes, 0);
        await call("messages_ack", { messageRefs: [list.messages[0].messageRef] });
        assert.equal((await call("daily_summary")).firstReplies, 1);
        assert.equal((await relay(receive("After ACK"))).status, 204);
      }
      if (!managed) {
        await q("mcp/clients/" + personal.id + "/revoke", {});
        assert.equal(await Message.countDocuments({ channel: "personal" }), 0);
        assert.equal(await take("e2ee"), null);
      }
      if (managed) {
        const status = await setup();
        assert.ok(status.channels.every(s => s.lastSeenAt));
        // Even swapping two valid encrypted values must fail closed for the damaged slot.
        const { Setup } = require("../../models/Facebook");
        const stored = await Setup.collection.findOne({});
        await Setup.updateOne({ _id: stored._id }, { $set: { "page.sealed": stored.personal.sealed } });
        const degraded = await q("mcp");
        assert.deepEqual(degraded.facebookChannels, ["personal"]);
        assert.equal(degraded.facebookSetup.channels[0].invalid, true);
        assert.equal(degraded.clients.find(c => c.facebookChannel === "page").authorizedUntil, null);
        await manage({ action: "remove", channel: "page", revision: status.revision });
        assert.equal((await fetch(verify + settings.FB_PAGE_VERIFY_TOKEN)).status, 404);
        assert.equal(await Registration.exists({ _id: app.id }), null);
        assert.deepEqual((await q("mcp")).facebookChannels, ["personal"]);
        assert.equal((await call("messages_list")).messages.length, 1);
        await manage({ action: "remove", channel: "personal", revision: (await setup()).revision });
        assert.equal(await Message.countDocuments({ channel: "personal" }), 0);
        assert.equal(await Consent.countDocuments({ channel: "personal" }), 0);
        await assert.rejects(call("messages_list"));
        assert.equal((await relay(packet("claim", { mode: "standard" }))).status, 404);
        assert.equal(await Registration.countDocuments({ owner: user._id }), 0);
        assert.deepEqual((await q("mcp")).facebookChannels, []);
      }
    }
  );

async function signInCoverage(q, t) {
  require("../helpers/facebook-signin")(t);
  const accounts = require("../../services/facebook/accounts");
  const health = require("../../services/facebook/sessionHealth");
  const signIn = require("../../services/facebook/signIn");
  const { Setup } = require("../../models/Facebook");
  const notices = require("../../models/Notification");
  const admin = "mcp/facebook/accounts";
  const read = () => q(admin).then(r => r.setup);
  const post = async (action, values, slot, status, endpoint = "mcp/facebook/login") =>
    q(endpoint, { revision: (await read()).revision, channel: "personal", slot, action, values }, status);
  const account = "99881122";
  const values = {
    username: account + "@example.invalid",
    password: secret(),
    label: "Test",
    monitor: true,
    peers: ["111"]
  };
  await post("add", values, undefined, 400, admin);
  const first = await post("add", values);
  assert.deepEqual(Object.keys(first), ["challenge"]);
  assert.equal((await read()).revision, "new");
  const proof = { ...first, code: "012345", method: "otp" };
  const added = await post("add", proof);
  assert.deepEqual(added, { channel: "personal", slot: "personal", configured: true });
  await post("add", proof, undefined, 409);
  await post("add", { ...values, username: account }, undefined, 409);
  const slot = added.slot;
  const initial = await accounts.get(slot);
  assert.equal(initial.session.cookie, "c_user=" + account + "; xs=synthetic-session-" + account);
  assert.equal((await read()).channels[1].monitor, true);
  const raw = JSON.stringify([
    await Setup.collection.findOne({}),
    await read(),
    await require("../../models/AuditLog").find().lean()
  ]);
  for (const s of [values.password, values.username, proof.code, first.challenge, initial.session.cookie, initial.key])
    assert.ok(!raw.includes(s));
  const payload = require("../../services/zaloBot/common").unwrap((await accounts.read()).personal.sealed);
  assert.deepEqual(Object.keys(payload.session).sort(), ["allPeers", "cookie", "e2ee", "peers"]);
  for (const s of [values.password, values.username, proof.code, "discard"])
    assert.ok(!JSON.stringify(payload).includes(s));

  const due = () => Setup.updateOne({}, { $set: { "personal.sessionNextAt": new Date(0) } });
  const scan = () => health.scan();
  const probe = t.mock.method(signIn, "check", async () => "network");
  await scan();
  assert.equal(probe.mock.callCount(), 0);
  await due();
  await Promise.all([scan(), scan()]);
  assert.equal(probe.mock.callCount(), 1);
  assert.equal((await read()).channels[1].sessionIssue, "network");
  assert.equal(await notices.countDocuments({ messageKey: "mcp.fbSessionAlert" }), 0);
  await due();
  probe.mock.mockImplementation(async () => "auth");
  await scan();
  const item = (await read()).channels[1];
  assert.equal(item.connectionIssue, "auth");
  assert.equal(item.state, "failed");
  await Promise.all([scan(), scan()]);
  await due();
  await scan();
  assert.equal(probe.mock.callCount(), 2);
  const alerts = await notices.find({ messageKey: "mcp.fbSessionAlert" }).lean();
  assert.equal(alerts.length, 1);
  assert.equal(String(alerts[0].user), initial.owner);
  assert.equal(alerts[0].params.account, "••••1122");
  assert.ok(!JSON.stringify(alerts).includes(account));
  probe.mock.restore();
  await post("renew", { username: "12345", password: secret() }, slot, 400);
  await post("renew", { session: "c_user=" + account + "; xs=rejected" }, slot, 400);
  assert.equal((await accounts.get(slot)).session.cookie, initial.session.cookie);
  const renew = value => post("renew", { session: "c_user=" + account + "; xs=" + value }, slot);
  await renew("first");
  const entered = Promise.withResolvers(),
    finish = Promise.withResolvers();
  const original = signIn.check;
  const late = t.mock.method(signIn, "check", async (uid, cookie, signal) => {
    if (!cookie.endsWith("=first")) return original(uid, cookie, signal);
    entered.resolve();
    return finish.promise;
  });
  await due();
  const check = scan();
  await Promise.race([entered.promise, check.then(() => assert.fail("probe did not start"))]);
  await renew("second");
  finish.resolve("auth");
  await check;
  late.mock.restore();
  assert.equal((await read()).channels[1].sessionIssue, null);
  assert.ok((await accounts.get(slot)).session.cookie.endsWith("=second"));
  await post("monitor", false, slot, 200, admin);
  await due();
  await scan();
  assert.equal((await read()).channels[1].monitor, false);
  await post("remove", undefined, slot, 200, admin);
}

async function multiple({ q, t, base, values, connect, call }) {
  const accounts = require("../../services/facebook/accounts");
  const supervisor = require("../../services/facebook/supervisor");
  const runner = require("../../services/facebook/runner");
  const { Setup } = require("../../models/Facebook");
  const admin = "mcp/facebook/accounts";
  const setup = () => q(admin).then(r => r.setup);
  const change = async (args, status) => q(admin, { revision: (await setup()).revision, ...args }, status);
  const add = async (channel, values, status) => (await change({ channel, action: "add", values }, status))?.slot;
  const shared = { ...values, notify: undefined, label: "Office" };
  const a = await add("page", shared);
  const b = await add("page", { ...shared, account: "55556666", token: secret(), label: "Store" });
  assert.match(b, /^page-[\w-]{24}$/);
  await add("page", shared, 409);
  const personal = account => ({
    session: "c_user=" + account + "; xs=" + secret(),
    account,
    peers: ["12345"],
    label: "Test"
  });
  const first = personal("765431"),
    second = personal("765432");
  await add("personal", { ...first, account: "777" }, 400);
  await add("personal", { ...first, session: first.session + "; xs=duplicate" }, 400);
  await add("personal", { ...first, e2ee: true }, 400);
  await add("personal", { ...first, allPeers: true }, 400);
  const x = await add("personal", {
      ...first,
      allPeers: true,
      peers: undefined,
      session: first.session + "; presence=unused"
    }),
    y = await add("personal", second);
  assert.match(y, /^personal-[\w-]{24}$/);
  const keys = await Promise.all([x, y].map(key => accounts.get(key)));
  assert.notEqual(keys[0].key, keys[1].key);
  assert.equal(keys[0].session.cookie, first.session);
  assert.ok(keys[0].session.allPeers);
  assert.deepEqual(keys[0].session.peers, []);
  const audience = { channel: "personal", slot: y, action: "audience" };
  await change({ ...audience, values: "true" }, 400);
  await change({ ...audience, values: true });
  assert.ok((await accounts.get(y)).session.allPeers);
  await change({ ...audience, values: false });
  assert.deepEqual((await accounts.get(y)).session, keys[1].session);
  assert.notEqual((await accounts.get(y)).version, keys[1].version);
  const hidden = await Setup.findOne().lean();
  assert.equal(hidden.extra, undefined);
  const raw = JSON.stringify([
    await Setup.collection.findOne({}),
    await q(admin),
    await q("mcp"),
    await require("../../models/AuditLog").find({}).lean()
  ]);
  for (const privateText of [first.session, second.session, ...keys.map(k => k.key)])
    assert.ok(!raw.includes(privateText));
  assert.deepEqual(new Set((await q("mcp")).facebookChannels), new Set([a, b, x, y]));
  const register = (slot, extra = {}) =>
    q(
      "mcp/clients",
      {
        name: "Messenger",
        redirectUri: callback,
        durationHours: 0,
        tool: "facebook_messages_list",
        facebookChannel: slot,
        ...extra
      },
      201
    );
  const primary = await register(a),
    other = await register(b);
  const personalApp = await register(x, {
    facebookConversations: true,
    facebookRecent: true,
    facebookReply: true,
    facebookFeatures: ["assets"]
  });
  await register(y);
  const beforeRenew = await accounts.get(y);
  const linked = await require("../../models/Mcp").Client.findOne({ facebookChannel: y }).select("+binding").lean();
  await q("mcp/facebook/login", {
    channel: "personal",
    action: "renew",
    slot: y,
    revision: (await setup()).revision,
    values: { username: beforeRenew.account, password: secret() }
  });
  const afterRenew = await accounts.get(y);
  assert.notEqual(afterRenew.session.cookie, beforeRenew.session.cookie);
  assert.deepEqual(
    { ...afterRenew, session: { ...afterRenew.session, cookie: beforeRenew.session.cookie } },
    beforeRenew
  );
  assert.equal(require("../../services/facebook/config").binding(linked, afterRenew), linked.binding);
  await change({ ...audience, values: true }, 409);
  await connect(other);
  const url = base + "/api/integrations/facebook/webhook";
  assert.equal(
    (await fetch(url + "?hub.mode=subscribe&hub.challenge=123&hub.verify_token=" + values.verify)).status,
    200
  );
  assert.equal((await setup()).channels.filter(c => c.verifiedAt).length, 2);
  const now = Date.now();
  const body = JSON.stringify({
    object: "page",
    entry: [values.account, "55556666"].map(id => ({
      id,
      messaging: ["/ai on", "Second"].map((text, i) => ({
        recipient: { id },
        sender: { id: "12345" },
        timestamp: now + i,
        message: { mid: "m" + i, text }
      }))
    }))
  });
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256": "sha256=" + createHmac("sha256", values.appSecret).update(body).digest("hex")
        }
      })
    ).status,
    200
  );
  const received = await call("facebook_messages_list");
  assert.equal(received.channel, "page");
  assert.deepEqual(
    received.messages.map(m => m.text),
    ["Second"]
  );
  assert.equal(await Message.countDocuments({ channel: b }), 1);
  assert.equal(await Message.countDocuments({ channel: a }), 0);
  const children = [];
  t.mock.method(runner, "launch", (cfg, run, probe, packet) => {
    const { promise, resolve } = Promise.withResolvers();
    const child = {
      slot: cfg.slot,
      run,
      probe,
      packet,
      done: promise,
      fail: resolve,
      stop() {
        this.stopped = true;
        resolve();
      }
    };
    children.push(child);
    return child;
  });
  const action = (slot, action) => change({ channel: "personal", slot, action });
  const pulse = c => c.packet({ action: "claim", mode: "standard" });
  const info = async slot => (await setup()).channels.find(c => c.slot === slot);
  const env = {
    FBCHAT_E2EE_BIN: "/bin/true",
    FBCHAT_E2EE_SHA256: createHash("sha256").update(require("node:fs").readFileSync("/bin/true")).digest("hex")
  };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  const testAccount = personal("765433");
  const encrypted = await add("personal", {
    ...testAccount,
    e2ee: true,
    session: testAccount.session + "; fr=fixture; datr=fixture"
  });
  const diagnostic = { phase: "e2eeConnect", code: "protocol_error" };
  const log = t.mock.method(require("../../services/logger"), "info", () => {});
  await action(encrypted, "check");
  await supervisor.reconcile();
  children.pop().fail({ reason: "e2ee", goDiagnostic: diagnostic });
  await t.waitFor(async () => assert.deepEqual((await info(encrypted)).goDiagnostic, diagnostic), { timeout: 4000 });
  assert.deepEqual(
    log.mock.calls.filter(c => c.arguments[0] === "facebook.go_connection_failed").map(c => c.arguments),
    [["facebook.go_connection_failed", diagnostic]]
  );
  log.mock.restore();
  assert.equal((await info(y)).goDiagnostic, null);
  await Setup.collection.updateOne(
    { _id: hidden._id },
    { $set: { [accounts.path(encrypted) + ".goDiagnostic.code"]: "untrusted" } }
  );
  assert.equal((await info(encrypted)).goDiagnostic, null);
  await action(encrypted, "check");
  assert.equal(accounts.stored(await accounts.read(), encrypted).goDiagnostic, undefined);
  await action(encrypted, "stop");
  await action(encrypted, "remove");

  await action(y, "check");
  await supervisor.reconcile();
  const failed = children.pop();
  failed.fail("network");
  await t.waitFor(async () => assert.equal((await info(y)).state, "failed"), { timeout: 4000 });
  assert.equal((await info(y)).connectionIssue, "network");
  assert.equal((await info(y)).running, false);
  assert.equal((await info(x)).connectionIssue, null);
  await action(y, "check");
  assert.equal((await info(y)).connectionIssue, null);
  await Promise.all([supervisor.reconcile(), supervisor.reconcile()]);
  assert.equal(children.length, 1);
  assert.equal(children[0].probe, true);
  assert.equal(await pulse(children[0]), null);
  children[0].stop();
  assert.equal((await info(y)).state, "checked");
  assert.equal((await info(y)).connectionIssue, null);
  assert.equal((await info(y)).running, false);
  await action(x, "start");
  await action(y, "start");
  await supervisor.reconcile();
  assert.equal(children.length, 3);
  const [one, two] = children.slice(1);
  await pulse(one);
  await pulse(two);
  assert.equal((await info(x)).state, "online");
  assert.equal((await info(y)).state, "online");
  await action(y, "check");
  assert.equal((await info(y)).state, "checking");
  await pulse(two);
  assert.equal((await info(y)).state, "online");
  const path = "mcp/facebook/operations";
  const input = {
    revision: (await setup()).revision,
    slot: y,
    name: "send",
    values: { peer: "12345", text: "private-draft" },
    confirmed: true
  };
  await q(path, { ...input, confirmed: false }, 400);
  await q(path, { ...input, name: "__proto__" }, 400);
  await q(path, { ...input, name: "secureSend" }, 400);
  await q(path, { ...input, values: { peer: "444", text: "no" } }, 400);
  const { Operation } = require("../../models/Facebook");
  const send = q(path, input);
  await t.waitFor(async () => assert.ok(await Operation.exists({ _id: two.run })), { timeout: 4000 });
  assert.ok(!JSON.stringify(await Operation.collection.findOne({ _id: two.run })).includes("private-draft"));
  await q(path, input, 409);
  assert.ok(!(await pulse(one))?.operation);
  const job = (await pulse(two)).operation;
  assert.equal(job.name, "send");
  assert.deepEqual(job.args, input.values);
  assert.ok(!(await pulse(two))?.operation);
  await two.packet({ action: "operationResult", ticket: job.ticket, ok: true, output: '{"success":1}' });
  assert.deepEqual(await send, { ok: true, output: '{"success":1}' });
  assert.equal(await Operation.countDocuments({}), 0);
  assert.ok(!JSON.stringify(await require("../../models/AuditLog").find({}).lean()).includes("private-draft"));
  await connect(personalApp);
  let timestamp = Date.now();
  const receive = (peer, text) =>
    one.packet({ action: "receive", mode: "standard", peer, mid: secret(), text, timestamp: ++timestamp });
  await receive("654321", "First message");
  await receive("654321", "/ai on");
  await receive(first.account, "/ai on");
  await receive(first.account, "Self");
  assert.equal((await call("facebook_inbox_summary")).messages, 1);
  assert.deepEqual(
    (await call("facebook_messages_list")).messages.map(m => m.text),
    ["First message"]
  );
  await receive("987654", "Shared");
  const firstPage = await call("facebook_conversations_list", { limit: 1 });
  const lastPage = await call("facebook_conversations_list", { cursor: firstPage.nextCursor, limit: 1 });
  assert.equal(lastPage.nextCursor, null);
  assert.notEqual(firstPage.conversations[0].conversationRef, lastPage.conversations[0].conversationRef);
  assert.equal((await call("facebook_inbox_summary")).conversations, 2);
  const recent = call("facebook_recent_conversations", { limit: 3 });
  await t.waitFor(async () => assert.ok(await Operation.exists({ _id: one.run })), { timeout: 4000 });
  const read = (await pulse(one)).operation;
  assert.equal(read.name, "conversations");
  assert.deepEqual(read.args, {});
  const chats = [
    { thread: "654321", name: "Linh", isGroup: false, allowed: true },
    { thread: "555444", name: "Team", isGroup: true, allowed: true },
    { thread: "999991", name: "Private", isGroup: false, allowed: false }
  ];
  await one.packet({ action: "operationResult", ticket: read.ticket, ok: true, output: JSON.stringify(chats) });
  const result = await recent;
  assert.deepEqual(
    result.conversations.map(c => c.name),
    ["Linh", "Team"]
  );
  assert.equal(result.conversations[0].conversationRef, lastPage.conversations[0].conversationRef);
  assert.deepEqual(Object.keys(result.conversations[0]).sort(), ["conversationRef", "isGroup", "name"]);
  assert.equal(
    (await call("facebook_conversation_messages", { conversationRef: result.conversations[0].conversationRef }))
      .messages.length,
    1
  );
  await require("../helpers/mcp-attachments").personal({
    call,
    receive,
    manage: async (action, values, ref, code) =>
      q("mcp/facebook/agent", { action, values, ref, revision: (await setup()).revision, slot: x }, code),
    claim: () => pulse(one),
    receipt: requestId => one.packet({ action: "receipt", state: "sent", requestId }),
    clientId: personalApp.id
  });
  await receive("654321", "/ai off");
  await receive("654321", "Private after opt-out");
  assert.equal((await call("facebook_inbox_summary")).conversations, 1);
  await action(x, "stop");
  await q(path, { ...input, slot: x, revision: (await setup()).revision }, 409);
  await assert.rejects(pulse(one), /lost_lease/);
  await supervisor.reconcile();
  assert.ok(one.stopped && !two.stopped);
  await change({ channel: "page", slot: a, action: "remove" });
  assert.equal(await Registration.exists({ _id: primary.id }), null);
  assert.equal((await call("facebook_messages_list")).messages.length, 1);
  assert.equal(await call("facebook_recent_conversations"), undefined);
  await action(y, "remove");
  await supervisor.reconcile();
  assert.equal(two.stopped, true);
  assert.equal(await Registration.countDocuments({ facebookChannel: y }), 0);
  assert.equal(await Registration.countDocuments({ facebookChannel: x }), 1);
}

async function pageMedia({ t, sdk, endpoint, bearer, sent, call, message, pagePost, peer, clientId }) {
  const files = require("../../services/zaloBot/media");
  const png = await require("sharp")({ create: { width: 3, height: 2, channels: 3, background: "red" } })
    .png()
    .toBuffer();
  const audio = Buffer.from([255, 241, 80, 128, 1, 31, 252, 0]);
  const data = Buffer.from("Document for test");
  const mock = t.mock.method(files, "download", async (url, domains, max, service) => {
    assert.equal(service, "facebook");
    assert.deepEqual(domains, ["*.fbcdn.net", "*.fbsbx.com"]);
    if (url.includes("voice")) return audio;
    if (url.includes("file.txt")) return data;
    return png;
  });
  const attachments = [
    { type: "image", payload: { url: "https://scontent.xx.fbcdn.net/photo.png?signature=secret" } },
    { type: "file", payload: { url: "https://cdn.fbsbx.com/file.txt" } },
    { type: "audio", payload: { url: "https://cdn.fbsbx.com/voice.aac" } }
  ];
  const image = message();
  image.message.attachments = attachments;
  await pagePost([image]);
  assert.equal((await call("messages_list")).messages.length, 0);
  const incoming = message();
  incoming.message.attachments = attachments;
  await pagePost([message("/ai on")]);
  const first = message(),
    second = message("another message");
  first.message.attachments = attachments;
  second.message.attachments = attachments;
  const wait = params =>
    fetch(endpoint + "/facebook/events/wait?" + new URLSearchParams(params), {
      headers: { Authorization: "Bearer " + bearer }
    });
  assert.equal((await wait({ kind: "group" })).status, 400);
  assert.equal((await wait({ kind: "all" })).status, 403);
  for (const kind of ["group", "all", "private"]) {
    const probe = await fetch(endpoint + "/facebook/inbox/status?kind=" + kind, {
      headers: { Authorization: "Bearer " + bearer }
    });
    assert.equal(probe.status, kind === "private" ? 200 : 403);
  }
  assert.equal((await wait({ cursor: "bad" })).status, 400);
  const inbox = require("../../services/facebook/inbox");
  const scan = inbox.events;
  const subscribed = Promise.withResolvers();
  const hook = t.mock.method(inbox, "events", (...args) => {
    const next = scan(...args);
    return async () => {
      const page = await next();
      if (!page.events.length) subscribed.resolve();
      return page;
    };
  });
  const waiting = wait({ kind: "private", timeout: 5 });
  await Promise.race([subscribed.promise, waiting.then(() => assert.fail("wait ended before subscribing"))]);
  await pagePost([incoming, first]);
  const result = await waiting;
  hook.mock.restore();
  assert.equal(result.status, 200);
  const notice = await result.json();
  assert.equal(notice.events.length, 1);
  assert.deepEqual(Object.keys(notice.events[0]).sort(), ["conversationRef", "messageRef", "sentAt"]);
  assert.match(notice.nextCursor, /^[a-f0-9]{24}$/);
  await pagePost([second]);
  const newer = await (await wait({ cursor: notice.nextCursor })).json();
  assert.equal(newer.events.length, 1);
  assert.notEqual(newer.events[0].messageRef, notice.events[0].messageRef);
  const list = await call("messages_list");
  assert.equal(list.messages.length, 2);
  assert.equal(list.messages[0].messageRef, notice.events[0].messageRef);
  assert.equal(list.messages[1].messageRef, newer.events[0].messageRef);
  assert.equal(list.messages[0].text, "");
  assert.deepEqual(await call("conversation_messages", { conversationRef: notice.events[0].conversationRef }), list);
  assert.deepEqual(
    list.messages[0].attachments.map(a => a.type),
    ["image", "file", "audio"]
  );
  assert.doesNotMatch(JSON.stringify([list, await Message.find().lean()]), /fbsbx|fbcdn|signature=secret/);
  const read = attachmentRef => sdk.callTool({ name: "facebook_attachment_read", arguments: { attachmentRef } });
  const [photo, doc, voice] = list.messages[0].attachments;
  const imageBlock = (await read(photo.attachmentRef)).content[0];
  assert.equal(imageBlock.type, "image");
  assert.equal(imageBlock.mimeType, "image/png");
  const docBlock = (await read(doc.attachmentRef)).content[0];
  assert.equal(docBlock.type, "resource");
  assert.equal(docBlock.resource.blob, data.toString("base64"));
  const voiceBlock = (await read(voice.attachmentRef)).content[0];
  assert.equal(voiceBlock.type, "audio");
  assert.equal(voiceBlock.data, audio.toString("base64"));
  await Registration.updateOne({ _id: clientId }, { $set: { requests: [] } });
  const download = require("../helpers/mcp-download").reader(endpoint, "facebook", bearer);
  const { get, refs } = await download(list.messages[0], data, "text/plain", 1);
  await download(list.messages[0], audio, "audio/aac", 2);
  assert.equal((await get({ ...refs, messageRef: list.messages[1].messageRef })).status, 403);
  const [ref, other] = list.messages.map(item => item.messageRef);
  await call("messages_ack", { messageRefs: [ref] });
  assert.equal((await read(photo.attachmentRef)).isError, true);
  assert.equal((await get()).status, 403);
  assert.equal(mock.mock.callCount(), 5);
  const stage = await call("photo_upload", { replyToMessageRef: ref, base64: png.toString("base64") });
  assert.equal(stage.format, "png");
  const upload = await fetch(endpoint + "/facebook/assets", {
    method: "POST",
    body: png,
    headers: {
      "content-type": "application/octet-stream",
      "X-Facebook-Reply-To": ref,
      Authorization: "Bearer " + bearer
    }
  });
  assert.equal(upload.status, 201);
  const { assetRef } = await upload.json();
  assert.notEqual(assetRef, stage.assetRef);
  assert.equal(await call("reply_preview", { replyToMessageRef: ref, assetRef: stage.assetRef }), undefined);
  assert.equal(await call("reply_preview", { replyToMessageRef: other, assetRef }), undefined);
  const args = { replyToMessageRef: ref, assetRef };
  assert.equal((await call("reply_preview", args)).canSend, true);
  const send = { ...args, eventId: "single-photo" };
  const receipt = await call("reply_send", send);
  assert.equal(receipt.state, "queued");
  await worker.drain();
  assert.equal(sent.length, 2);
  assert.ok(sent[1].includes('{"id":"' + peer + '"}'));
  assert.ok(sent[1].includes('name="filedata"'));
  assert.equal((await call("reply_send", send)).state, "sent");
  assert.equal((await Message.findOne({ messageRef: ref }).select("+reply")).reply, undefined);
  const metadata = { replyToMessageRef: other };
  await require("../helpers/mcp-attachments").attachments({
    endpoint,
    channel: "facebook",
    clientId,
    bearer,
    metadata,
    async deliver(assetRef, n) {
      const args = { replyToMessageRef: metadata.replyToMessageRef, assetRef };
      assert.equal((await call("reply_preview", args)).canSend, true);
      const ticket = await call("reply_send", { ...args, eventId: "binary-" + n });
      assert.equal(ticket.state, "queued");
      await worker.drain();
      assert.equal((await call("delivery_status", { requestId: ticket.requestId })).state, "sent");
      if (n < 10) {
        const text = "Another " + n;
        await pagePost([message(text)]);
        metadata.replyToMessageRef = (await call("messages_list")).messages.find(m => m.text === text).messageRef;
      }
      return sent.at(-1);
    }
  });
  mock.mock.mockImplementation(async () => {
    await pagePost([message("/ai off")]);
    return png;
  });
  assert.equal((await read(list.messages[1].attachments[0].attachmentRef)).isError, true);
  assert.equal((await call("messages_list")).messages.length, 0);
}
