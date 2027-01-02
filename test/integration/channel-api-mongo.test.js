"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomBytes } = require("node:crypto");
const { httpClient } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const createApp = require("../../app");
const services = require("../../services");
const { id, hash, wrap } = require("../../services/zaloBot/common");
const { Bot, Target, Delivery } = require("../../models/Zalo");
const { Consent, Message } = require("../../models/Facebook");
const transport = require("../../services/egress/transport");
const inbox = require("../../services/facebook/inbox");
const uri = process.env.MONGO_URI || "";
test(
  "Channel API scopes previews, history, templates, Zalo sends and consenting Messenger replies",
  {
    timeout: 60000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB"
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_channel_api_" + randomBytes(8).toString("hex") });
    const server = createApp().listen(0, "127.0.0.1");
    services.realtime.init(server);
    t.after(async () => {
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await require("../../services/eventDeliveries").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base
    });
    const user = await require("../../models/User").create({
      username: "api_fixture",
      name: "QIT",
      email: "api@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const owner = user._id;
    const session = async () => {
      const { token } = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Channel API fixture" });
      const { request } = await httpClient(base, token);
      await approve(token);
      return url =>
        async (action, body, status = 200) => {
          const result = await request("/api/admin/core/" + url + "/" + action, "POST", body);
          assert.equal(result.status, status, url + "/" + action + ": " + result.payload?.message);
          return result.payload?.data;
        };
    };
    const api = await session();
    const other = await session();
    const key = id(),
      botToken = "12345:" + id();
    const bot = await Bot.create({
      _id: key,
      owner,
      name: "Office",
      account: hash(key),
      token: wrap(botToken),
      hook: wrap(id()),
      revision: id(),
      active: true,
      verified: true,
      origin: base,
      groupRate: 3,
      daily: 30,
      limit: 300
    });
    const target = await Target.create({
      _id: id(),
      bot: key,
      owner,
      alias: "Linked group",
      state: "active",
      kind: "GROUP",
      revision: id(),
      chat: wrap("hidden-chat"),
      chatKey: hash("hidden-chat")
    });
    const path = "zalo/api/" + key;
    const z = api(path);
    const send = { method: "sendMessage", params: { target: target._id, text: "Hello" } };
    const execute = (input, ticket) => ({ ...input, confirm: true, confirmMethod: input.method, ticket });
    const calls = [];
    t.mock.method(transport, "agent", async () => null);
    t.mock.method(transport, "fetchJSON", async (url, opts) => {
      calls.push(url.hostname);
      if (url.hostname === "graph.facebook.com") {
        assert.equal(url.pathname, "/v27.0/me");
        assert.equal(opts.headers.Authorization, "Bearer " + process.env.FB_PAGE_ACCESS_TOKEN);
        return {
          ok: true,
          json: async () => ({ name: "Office", id: "4444", token: process.env.FB_PAGE_ACCESS_TOKEN })
        };
      }
      return {
        ok: true,
        json: async () => ({ ok: true, result: { id: key, account_name: "Office", token: botToken } })
      };
    });
    const catalog = await z("catalog", {});
    assert.ok(catalog.methods.includes("sendPhoto") && !catalog.methods.includes("getUpdates"));
    await api("zalo/api/" + id())("catalog", {}, 404);
    await z("preview", { method: "setWebhook", params: { url: "https://elsewhere.invalid" } }, 400);
    await z("preview", { method: "getUpdates", params: {} }, 400);
    await z("preview", { method: "getMe/../sendMessage", params: {} }, 400);
    await z("preview", { ...send, params: { ...send.params, chat_id: "raw" } }, 400);
    const first = await z("preview", send);
    assert.equal(first.preview.destination, target.alias);
    assert.ok(!JSON.stringify(first).includes("hidden-chat"));
    assert.deepEqual(calls, []);
    await other(path)("execute", execute(send, first.ticket), 409);
    await z("execute", execute({ ...send, params: { ...send.params, text: "changed" } }, first.ticket), 409);
    await Target.updateOne({ _id: target._id }, { $set: { revision: id() } });
    await z("execute", execute(send, first.ticket), 409);
    const body = execute(send, (await z("preview", send)).ticket);
    assert.equal((await z("execute", body)).state, "queued");
    await z("execute", body, 409);
    assert.equal(await Delivery.countDocuments({ bot: key }), 1);
    const identity = { method: "getMe", params: {} };
    const botInfo = await z("execute", execute(identity, (await z("preview", identity)).ticket));
    assert.equal(botInfo.accountName, "Office");
    assert.ok(!JSON.stringify(botInfo).includes(botToken));
    await z("template", { name: "Hello", text: "Example message" });
    const saved = (await z("list", { kind: "template" })).rows[0];
    assert.equal((await z("open", { key: saved.ref })).text, "Example message");
    const record = await mongoose.model("ChannelApiRecord").findById(saved.ref).select("+payload").lean();
    assert.ok(!record.payload.includes("Example message"));
    const records = mongoose.model("ChannelApiRecord");
    await records.insertMany(
      Array.from({ length: 30 }, () => ({
        _id: id(),
        bot: record.bot,
        owner: record.owner,
        kind: "log",
        name: "getMe",
        status: "ok",
        expires: record.expires
      }))
    );
    const firstPage = await z("list", { kind: "log" });
    assert.equal(firstPage.rows.length, 30);
    const secondPage = await z("list", { kind: "log", after: firstPage.next });
    assert.equal(secondPage.rows.length, 2);
    assert.equal(new Set([...firstPage.rows, ...secondPage.rows].map(row => row.ref)).size, 32);
    await z("list", { kind: "template", after: firstPage.next }, 400);
    const preview = await z("preview", identity);
    await Bot.updateOne({ _id: bot._id }, { $set: { revision: id() } });
    await z("execute", execute(identity, preview.ticket), 409);

    Object.assign(process.env, {
      FB_MESSENGER_OWNER_ID: String(owner),
      FB_PAGE_ID: "4444",
      FB_PAGE_ACCESS_TOKEN: id() + id(),
      FB_PAGE_APP_SECRET: id() + id(),
      FB_PAGE_VERIFY_TOKEN: id() + id(),
      FB_PERSONAL_ID: "2222",
      FB_PERSONAL_BRIDGE_SECRET: id() + id()
    });
    const fb = api("mcp/facebook/api/page"),
      personal = api("mcp/facebook/api/personal");
    assert.deepEqual((await personal("catalog", {})).methods, ["connection"]);
    await fb("open", { key: saved.ref }, 409);
    assert.deepEqual((await fb("list", { kind: "log" })).rows, []);
    await fb("preview", { method: "replyText", params: {} }, 400);
    const getPage = { method: "getPage", params: {} };
    const page = await fb("preview", getPage);
    assert.equal(calls.length, 1);
    await personal("execute", execute(getPage, page.ticket), 400);
    const profile = await fb("execute", execute(getPage, page.ticket));
    assert.deepEqual(profile, { name: "Office", matches: true });
    assert.deepEqual(calls, ["bot-api.zaloplatforms.com", "graph.facebook.com"]);

    const client = {
      _id: id(),
      generation: id(),
      facebookChannel: "page",
      facebookReply: true,
      facebookPhotos: true,
      grant: { issuedAt: new Date(Date.now() - 30000) }
    };
    t.mock.method(inbox, "active", async (_access, cfg) => (cfg.channel === "page" ? client : null));
    const cfg = await require("../../services/facebook/accounts").get("page");
    const incoming = (text, age) =>
      inbox.ingest(cfg, client, { peer: "5555", mid: id(), text, mode: "page", timestamp: Date.now() - age });
    await incoming("Example", 10000);
    const read = { method: "messages", params: {} };
    const { messages } = await fb("execute", execute(read, (await fb("preview", read)).ticket));
    assert.equal(messages.length, 1);
    assert.equal(messages[0].text, "Example");
    const photo = await require("sharp")({ create: { width: 2, height: 2, channels: 3, background: "red" } })
      .webp()
      .toBuffer();
    const image = {
      method: "replyPhoto",
      params: { replyToMessageRef: messages[0].messageRef, photo: { base64: photo.toString("base64") } }
    };
    const reply = await fb("preview", image);
    assert.ok(!JSON.stringify(reply).includes(image.params.photo.base64));
    const args = execute(image, reply.ticket);
    const answer = await fb("execute", args);
    assert.equal(answer.state, "queued");
    await fb("execute", args, 409);
    assert.equal(await Message.countDocuments({ state: "queued" }), 1);
    await incoming("Next", 5000);
    const next = await Message.findOne({ requestId: { $exists: false } }).lean();
    const text = { method: "replyText", params: { replyToMessageRef: next.messageRef, text: "Hi" } };
    const beforeStop = await fb("preview", text);
    await Consent.updateMany({}, { $set: { enabled: false } });
    await fb("execute", execute(text, beforeStop.ticket), 409);
  }
);
