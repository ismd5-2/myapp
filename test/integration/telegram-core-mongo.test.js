"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const { httpClient } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const createApp = require("../../app");
const services = require("../../services");
const { Bot, Target, Inbox, Delivery, Pin, Meter } = require("../../models/TelegramBot");
const { Policy, Client: Registration } = require("../../models/Mcp");
const worker = require("../../services/zaloBot/worker").telegram;
const common = require("../../services/zaloBot/common");
const outbox = require("../../services/zaloBot/outbox").telegram;
const transport = require("../../services/egress/transport");
const uri = process.env.TELEGRAM_TEST_MONGO_URI || process.env.MONGO_URI || "";
const secret = () => randomBytes(32).toString("base64url");
const callback = "https://client.example.invalid/telegram";
const options = {
  timeout: 60000,
  skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
};
test("Telegram combined poll and read-only status over real OAuth", options, scenario(true));
test(
  "Telegram pairing and an isolated MCP client with real PKCE, first-message delivery, one-time notice and revocation",
  { ...options, timeout: 180000 },
  scenario(false)
);
function scenario(combined) {
  return async t => {
    await mongoose.connect(uri, { dbName: "app_ci_telegram_" + randomBytes(8).toString("hex") });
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
      username: "telegram_fixture",
      name: "QIT",
      email: "telegram@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Telegram test" });
    const { request } = await httpClient(base, token);
    await approve(token);
    const q = async (path, body, expected = 200) => {
      const result = await request("/api/admin/core/" + path, body ? "POST" : "GET", body);
      assert.equal(result.status, expected, path + " " + result.status + " " + (result.payload?.message || ""));
      return result.payload?.data;
    };
    const send = async (path, body, status) => q("telegram/" + path, body, status);
    const { Event } = require("../../models/TelegramBot");
    const ownership = require("../../services/telegramBot/ownership");
    const sent = [];
    const inboundPhoto = await require("sharp")({
      create: { width: 36, height: 18, channels: 3, background: "#842312" }
    })
      .png()
      .withMetadata()
      .toBuffer();
    const typing = [];
    const download = t.mock.method(
      require("../../services/zaloBot/media"),
      "download",
      async (url, hosts, limit, service) => {
        assert.equal(service, "telegram");
        assert.deepEqual(hosts, ["api.telegram.org"]);
        assert.equal(url, "https://api.telegram.org/file/bot" + fixture + "/photos/mock.png");
        assert.equal(limit, 10 * 1024 * 1024);
        return inboundPhoto;
      }
    );
    const photos = [];
    let mediaRequest;
    const fixture = "18713:dummyForTests";
    const botUser = { id: 18713, is_bot: true, username: "fixture_bot", can_join_groups: true };
    let registered = { url: "https://elsewhere.invalid/webhook" };
    let sets = 0;
    const eventUrl = "https://events.example.com/telegram";
    const events = [];
    let signingKey;
    let nextError;
    t.mock.method(transport, "agent", async scope => {
      if (scope === "webhook") return {};
      assert.equal(scope, "telegram");
      return null;
    });
    t.mock.method(transport, "fetchJSON", async (url, options) => {
      if (url.href === eventUrl) {
        const signature = require("node:crypto")
          .createHmac("sha256", signingKey)
          .update(options.headers["X-QuangIT-Timestamp"] + ".")
          .update(options.body)
          .digest("hex");
        assert.equal(options.headers["X-QuangIT-Signature"], "sha256=" + signature);
        events.push(JSON.parse(options.body));
        return { status: 204 };
      }
      assert.equal(url.hostname, "api.telegram.org");
      const response = result => ({ ok: true, json: async () => ({ ok: true, result }) });
      if (url.pathname.endsWith("/sendPhoto")) {
        photos.push(options.body);
        return response({ message_id: 800 + photos.length });
      }
      if (["sendDocument", "sendVoice", "sendSticker"].includes(url.pathname.split("/").at(-1))) {
        mediaRequest = { method: url.pathname.split("/").at(-1), body: options.body };
        return response({ message_id: 900 });
      }
      const data = JSON.parse(options.body);
      switch (url.pathname.split("/").at(-1)) {
        case "getFile":
          assert.equal(data.file_id, "private_file_id");
          return response({ file_id: data.file_id, file_path: "photos/mock.png", file_size: inboundPhoto.length });
        case "sendChatAction":
          typing.push(data);
          return response(true);
        case "getMe":
          return response(botUser);
        case "getWebhookInfo":
          return response(registered);
        case "setWebhook":
          registered = data;
          sets++;
          return response(true);
        case "getChatMember":
          return response({
            user: { id: Number(data.user_id), is_bot: data.user_id === "18713" },
            status: "administrator"
          });
        case "sendMessage":
          if (nextError) {
            const error = nextError;
            nextError = null;
            if (error === "unknown") throw Error("interrupted");
            return { ok: false, json: async () => ({ ok: false, error_code: error, parameters: { retry_after: 3 } }) };
          }
          sent.push(data);
          return response({ message_id: sent.length });
        default:
          throw Error("unexpected API call");
      }
    });
    globalThis.configs = Object.freeze({
      ...globalThis.configs,
      site_url: "https://example.invalid",
      telegram_bot_token: "18713:loginToken"
    });
    const credentials = { name: "Test", token: fixture };
    await send("save", credentials, 409);
    assert.equal(await Bot.countDocuments(), 0);
    globalThis.configs = Object.freeze({ ...globalThis.configs, telegram_bot_token: "" });
    await send("save", credentials, 409);
    registered = { url: "" };
    await ownership.reserve("addon", fixture);
    await assert.rejects(ownership.reserve("login", "18713:rotated"));
    await send("save", credentials, 409);
    await ownership.release("addon", fixture);
    await send("save", credentials);
    const saved = await Bot.findOne().select("+hook").lean();
    const ref = { bot: saved._id };
    assert.equal(saved.active, false);
    await assert.rejects(ownership.reserve("login", fixture));
    await assert.rejects(ownership.reserve("addon", fixture));
    registered = { url: "https://elsewhere.invalid/webhook" };
    await send("activate", { ...ref, takeover: true }, 409);
    assert.equal(sets, 0);
    registered = { url: "" };
    const proof = await send("activate", ref);
    assert.equal(sets, 1);
    assert.equal(registered.drop_pending_updates, false);
    assert.deepEqual(registered.allowed_updates, ["message", "my_chat_member"]);
    assert.match(proof.command, /^\/verify [\w-]{24}$/);
    const hook = common.unwrap(saved.hook);
    const endpointPath = "/api/integrations/telegram-bot/webhook/" + saved._id;
    assert.equal(registered.url, "https://example.invalid" + endpointPath);
    let counter = 1;
    const post = (body, key = hook) =>
      fetch(base + endpointPath, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": key },
        body: JSON.stringify(body)
      });
    const update = (text, group = false, extra = {}) => ({
      update_id: counter++,
      message: {
        message_id: counter,
        date: Math.ceil(Date.now() / 1000),
        from: { id: 771, is_bot: false, first_name: "An" },
        chat: group ? { id: -100123, type: "supergroup" } : { id: 771, type: "private" },
        ...(group ? { is_topic_message: true, message_thread_id: 88 } : {}),
        text,
        ...extra
      }
    });
    assert.equal((await post(update(proof.command), "wrong")).status, 403);
    assert.equal((await post(update(proof.command, true))).status, 200);
    await post(update(proof.command, false, { forward_origin: { type: "user" } }));
    assert.equal((await Bot.findById(saved._id)).active, false);
    const verify = update(proof.command);
    assert.equal((await post(verify)).status, 200);
    await post(verify);
    assert.equal((await send("test", ref)).verified, true);
    // API previews are local and single use. The existing receiver keeps the same secret.
    {
      const root = "api/" + saved._id;
      const meta = await send(root);
      assert.equal(Object.keys(meta.schema.methods).length, 194);
      assert.deepEqual(meta.updates, ["message", "my_chat_member"]);
      assert.equal(meta.capture, false);
      assert.ok(!JSON.stringify(meta).includes(fixture));
      const preview = (body, status) => send(root + "/preview", body, status);
      const execute = (body, ticket, status) =>
        send(root + "/execute", { ...body, ticket, confirm: true, confirmMethod: body.method }, status);
      const me = { method: "getMe", params: {} };
      const first = await preview(me);
      assert.equal(first.risk, "read");
      await execute({ method: "getWebhookInfo", params: {} }, first.ticket, 409);
      assert.deepEqual((await execute(me, first.ticket)).result, botUser);
      await execute(me, first.ticket, 409);
      const history = await send(root + "/list", { kind: "log" });
      assert.equal(history.rows[0].name, "getMe");
      const earlier = await send(root + "/list", { kind: "log", after: history.rows[0].ref });
      assert.deepEqual(earlier.rows, []);
      await send(root + "/list", { kind: "template", after: history.rows[0].ref }, 400);
      await preview({ method: "unlisted", params: {} }, 400);
      await preview({ method: "setWebhook", params: { url: "https://elsewhere.invalid" } }, 400);
      const apply = async body => execute(body, (await preview(body)).ticket);
      const configure = enabled =>
        apply({
          method: "configureInbox",
          params: { enabled, rules: enabled ? [{ action: "mark", event: "poll", match: "", text: "" }] : [] }
        });
      const original = { method: "setWebhook", params: { allowed_updates: meta.updates, max_connections: 40 } };
      const hookUpdate = {
        method: "setWebhook",
        params: { allowed_updates: [...meta.updates, "poll"], max_connections: 30 }
      };
      const proofHook = await preview(hookUpdate);
      assert.equal(sets, 1);
      assert.ok(!JSON.stringify(proofHook).includes(hook));
      await execute(original, proofHook.ticket, 409);
      await execute(hookUpdate, proofHook.ticket);
      assert.equal(sets, 2);
      assert.equal(registered.secret_token, hook);
      assert.equal(registered.url, "https://example.invalid" + endpointPath);
      assert.deepEqual((await send(root)).updates, hookUpdate.params.allowed_updates);
      const evt = { update_id: counter++, poll: { id: "abc", question: "Do not store this" } };
      const recent = () => send(root + "/list", { kind: "inbox" });
      await post(evt);
      assert.equal((await recent()).rows.length, 0);
      await configure(true);
      evt.update_id = counter++;
      assert.equal((await post(evt)).status, 200);
      await post(evt);
      const list = (await recent()).rows;
      assert.equal(list.length, 1);
      assert.equal(list[0].status, "flagged");
      assert.deepEqual(await send(root + "/open", { kind: "inbox", key: list[0].ref }), {
        event: "poll",
        update_id: evt.update_id,
        poll_id: "abc"
      });
      await configure(false);
      assert.equal((await recent()).rows.length, 0);
      await apply(original);
      assert.equal(registered.secret_token, hook);
      const sample = { method: "sendMessage", params: { chat_id: 771, text: "test" } };
      await send(root + "/template", { name: "draft", ...sample });
      const template = (await send(root + "/list", { kind: "template" })).rows[0];
      const item = { kind: "template", key: template.ref };
      assert.deepEqual(await send(root + "/open", item), sample);
      await send(root + "/remove", item);
      await send(root + "/open", item, 409);
      const uploaded = await send(root + "/upload", { part: 0, body: "YWJj", name: "proof.pdf" });
      const fileBody = {
        method: "sendDocument",
        params: { chat_id: 771, document: "attach://f0" },
        files: { f0: uploaded.ref }
      };
      assert.equal((await preview(fileBody)).files[0].size, 3);
      await send(root + "/template", { name: "file", method: fileBody.method, params: fileBody.params }, 400);
      assert.equal(sent.length, 0);
    }
    // Restore the loopback OAuth issuer used by the disposable HTTP test server.
    globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
    await Bot.updateOne({ _id: saved._id }, { $set: { origin: base } });
    registered.url = base + endpointPath;
    await send("configure", {
      ...ref,
      mcp: true,
      privateLink: false,
      actions: ["status", "help"],
      ask: true,
      language: "vi",
      limit: 3000,
      groupRate: 20,
      daily: 30,
      fallback: "none",
      cpu: 90,
      ram: 90,
      disk: 90,
      quietStart: -1,
      quietEnd: -1
    });
    const bot = await Bot.findById(saved._id).lean();
    assert.equal(await require("../../models/Zalo").Bot.countDocuments(), 0);
    for (const kind of ["PRIVATE", "GROUP"]) {
      const { command } = await send("pin", { ...ref, kind, alias: "Team " + kind });
      if (kind === "GROUP") {
        assert.match(command, /^\/bind@fixture_bot /);
        await post(update(command, true, { from: { id: 997, is_bot: false } }));
        await worker.drain();
        assert.equal(await Target.countDocuments({ kind }), 0);
      }
      const msg = update(command, kind === "GROUP");
      await Promise.all([post(msg), post(msg)]);
      assert.equal(await Inbox.countDocuments({ state: "queued" }), 1);
      await worker.drain();
      const paired = await Target.findOne({ kind });
      assert.equal(paired?.state, "paired");
      const ticket = await send("proof", { target: paired._id });
      await worker.deliver(ticket);
      await send("confirm", { target: paired._id, code: sent.at(-1).text.slice(-6) });
    }
    assert.equal(sent.length, 2);
    assert.equal(sent[1].message_thread_id, 88);
    const group = await Target.findOne({ kind: "GROUP" }).lean(),
      groupRef = group._id;
    await Policy.create({
      _id: "mcp",
      revision: secret(),
      enabled: true,
      operations: true,
      operationsRevision: secret()
    });
    await send("aiSettings", { revision: 0, media: true, links: false, auto: false });
    const policy = {
      ...require("../../services/zaloBot/policy").telegram.defaults(bot),
      readIncoming: true,
      ackIncoming: true,
      allowReply: true,
      rawWebhook: true,
      upload: true,
      library: true,
      richText: true,
      typing: true,
      botInfo: true,
      incomingTypes: ["image", "voice", "file"],
      types: ["text", "png", "pdf", "ogg", "sticker"]
    };
    const client = await q(
      "mcp/clients",
      {
        tool: "telegram_group_send",
        redirectUri: callback,
        name: "Telegram fixture",
        durationHours: 0,
        telegramGroups: [{ groupRef, automatic: true, policy }],
        privatePolicy: {
          ...policy,
          rawWebhook: false,
          allowInitiate: false,
          audience: "linked",
          privateNotice: "Xin chào! Gửi /ai off để dừng."
        }
      },
      201
    );
    assert.equal(client.telegram.groups[0].alias, group.alias);
    assert.equal(client.telegram.policyVersion, 1);
    assert.equal(client.tools.length, 18);
    assert.ok(client.tools.includes("telegram_attachment_read"));
    assert.ok(!client.tools.includes("telegram_voice_transcribe"));
    assert.doesNotMatch(client.scope, /zalo/);
    const connection = await require("../helpers/bot-mcp-client")({
      client,
      channel: "telegram",
      endpoint,
      callback,
      q
    });
    sdk = connection.sdk;
    const headers = { Authorization: "Bearer " + connection.bearer };
    const waitForEvents = (channel, query = "") =>
      fetch(endpoint + "/" + channel + "/events/wait" + query, { headers, signal: AbortSignal.timeout(6000) });
    assert.equal((await waitForEvents("zalo")).status, 403);
    assert.equal((await waitForEvents("telegram", "?cursor=invalid")).status, 400);
    assert.deepEqual((await sdk.listTools()).tools.map(x => x.name).sort(), client.tools.sort());
    const invoke = async (name, args = {}) => {
      const result = await sdk.callTool({ name: "telegram_" + name, arguments: args });
      assert.ok(result.structuredContent, name + " failed");
      return result.structuredContent;
    };
    if (combined) {
      return require("../helpers/zalo-combined-wait")(t, {
        channel: "telegram",
        endpoint,
        bearer: connection.bearer,
        clientId: client.id,
        invoke,
        sendInbound: (kind, text) => post(kind === "GROUP" ? update("@fixture_bot " + text, true) : update(text))
      });
    }
    assert.equal((await invoke("group_list")).groups[0].quoteSupported, true);
    const callbackPath = "mcp/clients/" + client.id + "/telegram-webhook";
    const hookConfig = await q(callbackPath, { action: "save", revision: "new", url: eventUrl, enabled: false });
    signingKey = hookConfig.secret;
    assert.equal((await q(callbackPath, { action: "test", revision: hookConfig.revision })).verified, true);
    await q(callbackPath, { action: "save", revision: hookConfig.revision, url: eventUrl, enabled: true });
    assert.equal(events[0].eventType, "telegram.webhook.test");
    for (const msg of [
      update("ordinary message", true),
      update("@fixture_bot WRONG", true, { message_thread_id: 89 }),
      update("@fixture_bot OTP 123456", true),
      update("@fixture_bot Text", true, { forward_origin: { type: "chat" } }),
      update("/start link_xxxxx"),
      update("/status@otherbot"),
      update("@fixture_bot Before authorization", true, { date: Math.floor(Date.now() / 1000) - 60 })
    ])
      await post(msg);
    assert.equal(await Event.countDocuments(), 0);
    const waiting = waitForEvents("telegram", "?timeout=5");
    await require("../helpers/core-client").until(() =>
      Registration.exists({ _id: client.id, telegramWait: { $type: "string" } })
    );
    const msg = update("@fixture_bot Yêu cầu thử", true);
    await Promise.all([post(msg), post(msg)]);
    assert.equal(await Event.countDocuments(), 1);
    const item = (await invoke("group_messages_list")).messages[0];
    await require("../../services/zaloBot/webhook").telegram.dispatch();
    assert.equal(events[1]?.eventType, "telegram.group.message.received");
    assert.equal(events[1].messageRef, item.messageRef);
    assert.doesNotMatch(JSON.stringify(events), /-100123|Yêu cầu|fixture_bot/);
    const wake = await (await waiting).json();
    assert.equal(wake.events.length, 1);
    assert.equal(wake.events[0].messageRef, item.messageRef);
    assert.equal(wake.events[0].groupRef, groupRef);
    assert.doesNotMatch(JSON.stringify(wake), /-100123|Yêu cầu|fixture_bot/);
    assert.equal(item.text, "Yêu cầu thử");
    assert.equal(item.rawWebhook.message.message_thread_id, 88);
    const draft = { groupRef, text: "Đã nhận", replyToMessageRef: item.messageRef };
    const preview = await invoke("group_preview", draft);
    assert.equal(preview.deliveryMode, "native");
    assert.equal(preview.requiresApproval, true);
    assert.equal(sent.length, 2);
    const args = { ...draft, eventId: "group-reply" };
    const ticket = await invoke("group_send", args);
    assert.equal(ticket.state, "pending_approval");
    assert.equal((await invoke("group_send", args)).requestId, ticket.requestId);
    await invoke("group_messages_ack", { messageRefs: [item.messageRef] });
    assert.equal((await Event.findById(item.messageRef).select("+body")).body, undefined);
    const approveTicket = async ({ requestId }) => {
      const row = await Delivery.findById(requestId);
      await send("approve", { requestId, digest: row.hash });
    };
    await approveTicket(ticket);
    await Promise.all([worker.deliver(ticket), worker.deliver(ticket)]);
    assert.equal((await invoke("delivery_status", { requestId: ticket.requestId })).state, "accepted");
    assert.equal(sent.length, 3);
    assert.deepEqual(sent.at(-1).reply_parameters, {
      message_id: msg.message.message_id,
      allow_sending_without_reply: false
    });
    assert.equal(sent.at(-1).message_thread_id, 88);
    assert.equal(sent.at(-1).chat_id, "-100123");
    const dm = update("Hỏi riêng");
    await post(dm);
    await post(dm);
    assert.equal(await Event.countDocuments({ kind: "PRIVATE" }), 1);
    const notice = await Delivery.findOne({ topic: "privateNotice" });
    await worker.deliver({ requestId: notice._id });
    assert.equal(sent.at(-1).text, client.telegram.privatePolicy.privateNotice);
    const personal = (await invoke("private_messages_list")).messages[0];
    assert.equal(personal?.text, "Hỏi riêng");
    assert.equal(personal.rawWebhook, undefined);
    const answer = { text: "Xin chào", replyToMessageRef: personal.messageRef };
    assert.equal((await invoke("private_reply_preview", answer)).deliveryMode, "native");
    const personalTicket = await invoke("private_reply_send", { ...answer, eventId: "private-reply" });
    await approveTicket(personalTicket);
    await invoke("private_messages_ack", { messageRefs: [personal.messageRef] });
    await worker.deliver(personalTicket);
    assert.equal(sent.at(-1).chat_id, "771");
    assert.equal(sent.at(-1).reply_parameters.message_id, dm.message.message_id);
    const waitPrivate = waitForEvents("telegram", "?kind=private&timeout=5");
    await require("../helpers/core-client").until(() =>
      Registration.exists({ _id: client.id, telegramPrivateWait: { $type: "string" } })
    );
    const incoming = update(undefined, false, {
      caption: "Ảnh mẫu",
      photo: [{ file_id: "private_file_id", width: 36, height: 18, file_size: inboundPhoto.length }]
    });
    assert.equal((await post(incoming)).status, 200);
    const signal = await (await waitPrivate).json();
    assert.equal(signal.events[0].conversationRef, personal.conversationRef);
    assert.doesNotMatch(JSON.stringify(signal), /Ảnh mẫu|private_file_id|chat_id/);
    const received = (await invoke("private_messages_list")).messages[0];
    assert.equal(received.caption, "Ảnh mẫu");
    assert.doesNotMatch(JSON.stringify(received), /private_file_id|api.telegram.org|dummyForTests/);
    const read = () =>
      sdk.callTool({
        name: "telegram_attachment_read",
        arguments: { attachmentRef: received.attachments[0].attachmentRef }
      });
    const result = await read();
    assert.equal(result.structuredContent?.mimeType, "image/png");
    const bytes = Buffer.from(result.content.find(c => c.type === "image").data, "base64");
    assert.equal((await require("sharp")(bytes).metadata()).exif, undefined);
    assert.equal((await invoke("bot_info")).name, "fixture_bot");
    assert.equal((await invoke("chat_action", { groupRef, action: "typing" })).ok, true);
    assert.deepEqual(typing, [{ chat_id: "-100123", message_thread_id: 88, action: "typing" }]);
    await Registration.updateOne({ _id: client.id }, { $set: { requests: [] } });
    const binary = await require("../helpers/mcp-download").reader(endpoint, "telegram", connection.bearer)(
      received,
      inboundPhoto,
      "image/png"
    );
    const destination = { replyToMessageRef: received.messageRef };
    const meta = Buffer.from(JSON.stringify({ ...destination, format: "png", alias: "Receipt" })).toString("base64url");
    const uploadPhoto = channel =>
      fetch(endpoint + "/" + channel + "/assets", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/octet-stream", "X-Telegram-Meta": meta },
        body: inboundPhoto
      });
    assert.equal((await uploadPhoto("zalo")).status, 403);
    const stored = await uploadPhoto("telegram");
    assert.equal(stored.status, 201);
    const { assetRef } = await stored.json();
    assert.equal((await invoke("asset_list", destination)).assets[0].assetRef, assetRef);
    assert.equal((await invoke("group_preview", { groupRef, assetRef })).decision, "block");
    const photoAnswer = { ...destination, assetRef, text: "Đã nhận", text_styles: [{ start: 0, len: 2, st: ["b"] }] };
    assert.equal((await invoke("private_reply_preview", photoAnswer)).decision, "review");
    const reply = await invoke("private_reply_send", { ...photoAnswer, eventId: "private-photo" });
    await approveTicket(reply);
    await invoke("private_messages_ack", { messageRefs: [received.messageRef] });
    assert.equal((await read()).isError, true);
    assert.equal((await binary.get()).status, 403);
    assert.equal(download.mock.callCount(), 2);
    await worker.deliver(reply);
    assert.equal((await Delivery.findById(reply.requestId)).state, "accepted");
    assert.equal(photos.length, 1);
    assert.ok(photos[0].includes('name="caption_entities"\r\n\r\n[{"type":"bold","offset":0,"length":2}]'));
    assert.ok(photos[0].includes('"message_id":' + incoming.message.message_id));
    assert.equal(await Delivery.countDocuments({ source: "consent" }), 1);
    await post(update("/ai off"));
    await post(update("Không xử lý"));
    assert.equal((await invoke("private_messages_list", { onlyUnacknowledged: false })).messages.length, 0);
    await require("../helpers/mcp-attachments").attachments({
      endpoint,
      channel: "telegram",
      clientId: client.id,
      bearer: connection.bearer,
      metadata: { groupRef, alias: "Receipt" },
      async deliver(assetRef, n) {
        const args = { groupRef, assetRef };
        assert.equal((await invoke("group_preview", args)).decision, "review");
        const ticket = await invoke("group_send", { ...args, eventId: "binary-" + n });
        await approveTicket(ticket);
        await worker.deliver(ticket);
        assert.equal((await Delivery.findById(ticket.requestId)).state, "accepted");
        assert.equal(photos.length, 1 + [1, 5, 10].indexOf(n) + 1);
        return photos.at(-1);
      }
    });
    await require("../helpers/mcp-attachments").botFiles({
      endpoint,
      channel: "telegram",
      clientId: client.id,
      bearer: connection.bearer,
      groupRef,
      invoke,
      async submit(ticket, method) {
        await approveTicket(ticket);
        mediaRequest = null;
        await worker.deliver(ticket);
        assert.equal((await Delivery.findById(ticket.requestId)).state, "accepted");
        assert.equal(mediaRequest.method, method);
        return mediaRequest.body;
      }
    });
    await require("../helpers/mcp-attachments").quota(client.id);
    const cancelled = await invoke("group_send", { groupRef, text: "Thu hồi", eventId: "cancel" });
    await approveTicket(cancelled);
    await q("mcp/clients/" + client.id + "/revoke", {});
    await worker.deliver(cancelled);
    assert.equal((await Delivery.findById(cancelled.requestId)).state, "cancelled");
    assert.equal(sent.length, 5);
    // Admin uses the same verified topic and outbox, including for a two-step send.
    const photo = await require("sharp")({ create: { width: 24, height: 12, channels: 3, background: "#154ecd" } })
      .png()
      .toBuffer();
    const split = {
      target: groupRef,
      eventId: common.id(),
      separate: true,
      media: { format: "jpg", base64: photo.toString("base64") },
      text: "🥣 <b>Xin</b> chào",
      parse_mode: "html"
    };
    const upload = common.id();
    const previousPhotos = photos.length;
    await send("stagePart", { upload, position: 0, base64: split.media.base64 });
    const staged = { format: split.media.format, upload, count: 1 };
    assert.equal(await require("../../models/Zalo").Segment.countDocuments(), 0);
    const pair = await send("send", { ...split, media: undefined, staged });
    assert.equal((await send("send", split)).requestId, pair.requestId);
    await Promise.all([worker.deliver(pair), worker.deliver(pair)]);
    const done = await Delivery.findById(pair.requestId).select("+photoReceipt +body");
    assert.equal(done.state, "accepted");
    assert.ok(done.photoAcceptedAt);
    assert.equal(common.unwrap(done.photoReceipt), String(801 + previousPhotos));
    assert.equal(done.body, undefined);
    assert.equal(photos.length, previousPhotos + 1);
    assert.ok(photos.at(-1).includes('name="message_thread_id"\r\n\r\n88'));
    assert.ok(!photos.at(-1).includes('name="caption"'));
    assert.equal(sent.at(-1).message_thread_id, 88);
    assert.equal(sent.at(-1).text, "🥣 Xin chào");
    assert.deepEqual(sent.at(-1).entities, [{ type: "bold", offset: 3, length: 3 }]);
    const partial = await send("send", { ...split, eventId: common.id() });
    nextError = "unknown";
    await worker.deliver(partial);
    await worker.deliver(partial);
    const uncertain = await Delivery.findById(partial.requestId);
    assert.equal(uncertain.state, "unknown");
    assert.ok(uncertain.photoAcceptedAt);
    assert.equal(photos.length, previousPhotos + 2);
    const queued = () =>
      outbox.record({
        bot,
        target: group,
        source: "admin",
        eventId: common.id(),
        topic: "text",
        payload: { text: "Test" }
      });
    const busy = await queued();
    nextError = 429;
    await worker.deliver(busy);
    const retry = await Delivery.findById(busy.requestId);
    assert.equal(retry.state, "queued");
    assert.ok(retry.nextAt > new Date());
    const unknown = await queued();
    nextError = "unknown";
    await worker.deliver(unknown);
    await worker.deliver(unknown);
    assert.equal((await Delivery.findById(unknown.requestId)).state, "unknown");
    await post(update("/help@fixture_bot"));
    await worker.drain();
    const command = await Delivery.findOne({ source: "command" });
    assert.equal(command.topic, "help");
    await worker.deliver({ requestId: command._id });
    assert.equal(sent.at(-1).chat_id, "771");
    await Target.updateOne({ kind: "PRIVATE" }, { $set: { topics: ["commerce"] } });
    await worker.privateEvent({ owner: user._id, category: "account", titleKey: "shop.orders", ref: "test-order" });
    assert.equal(await Delivery.countDocuments({ source: "personal", topic: "commerce" }), 1);
    await Target.updateOne({ _id: groupRef }, { $set: { topics: ["security"] } });
    for (const active of [false, true, true, false]) await worker.alerts({ topic: "security", active, scope: "test" });
    assert.equal(await Delivery.countDocuments({ source: "alert", topic: "security" }), 2);
    await send("aiStop", { revision: 1 });
    assert.equal((await require("../../services/zaloBot/controls").telegram.read()).stopped, true);
    assert.equal((await require("../../services/zaloBot/controls").read()).stopped, false);
    const pending = await queued();
    await post({
      update_id: counter++,
      my_chat_member: { chat: { id: -100123 }, new_chat_member: { user: botUser, status: "kicked" } }
    });
    await worker.deliver(pending);
    assert.equal((await Delivery.findById(pending.requestId)).state, "cancelled");
    assert.equal((await Target.findById(groupRef)).state, "blocked");
    assert.doesNotMatch(JSON.stringify(await q("telegram")), /dummyForTests|-100123|\/verify /);
  };
}
