"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const { Bot, Control, Delivery, Target } = require("../../models/Zalo");
const { Event, Offset, Conversation } = require("../../models/ZaloInbox");
const { Client } = require("../../models/Mcp");
const { id, hash, wrap } = require("../../services/zaloBot/common");
const controls = require("../../services/zaloBot/controls");
const rules = require("../../services/zaloBot/policy");
const inbox = require("../../services/zaloBot/inbox");
const uri = process.env.ZALO_TEST_MONGO_URI || process.env.MONGO_URI;
test(
  "Zalo server controls and raw webhook isolation",
  {
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB",
    timeout: 30000
  },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_zalo_controls_" + randomBytes(8).toString("hex") });
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await Promise.all([Control, Delivery, Event, Offset, Client, Target, Conversation].map(m => m.init()));
    const owner = new mongoose.Types.ObjectId();
    const admin = { _id: owner, role: "admin" };
    const settings = { auto: true, links: false, media: false, revision: 0 };
    await assert.rejects(controls.update({ _id: owner, role: "user" }, "aiSettings", settings));
    await controls.update(admin, "aiSettings", settings);
    await assert.rejects(controls.update(admin, "aiSettings", { ...settings, auto: false }));
    const bot = {
      _id: id(),
      owner,
      active: true,
      verified: true,
      mcp: true,
      groups: true,
      groupRate: 10,
      daily: 100,
      limit: 1000
    };
    const origin = "https://bot.example.org";
    t.mock.method(require("../../services/config"), "get", (key, other) => (key === "site_url" ? origin : other));
    const hook = id();
    await Bot.create({ ...bot, origin, hook: wrap(hook) });
    const target = await Target.create({
      _id: id(),
      owner,
      bot: bot._id,
      kind: "GROUP",
      chatKey: hash(bot._id, "room"),
      revision: id(),
      state: "active"
    });
    const policy = { ...rules.defaults(bot), mode: "auto", readIncoming: true, ackIncoming: true };
    const args = { bot, target, client: { owner, _id: id() }, payload: { text: "Hello" }, policy };
    assert.deepEqual(await rules.evaluate(args), { decision: "allow", reason: "automatic" });
    const jobs = ["queued", "pending_approval", "accepted", "queued"].map((state, i) => ({
      _id: id(),
      owner,
      source: i === 3 ? "admin" : "mcp",
      state,
      body: "private"
    }));
    await Delivery.create(jobs);
    await controls.update(admin, "aiStop", { revision: 1 });
    assert.equal((await rules.evaluate(args)).reason, "stopped");
    assert.equal(await Delivery.countDocuments({ state: "cancelled", body: { $exists: false } }), 2);
    assert.equal(await Delivery.countDocuments({ state: "accepted" }), 1);
    assert.equal(await Delivery.countDocuments({ source: "admin", state: "queued" }), 1);
    await controls.update(admin, "aiResume", { revision: 2 });
    assert.equal((await controls.read()).epoch, 1);
    assert.equal((await controls.read(true)).history.length, 3);
    assert.equal((await controls.read()).history, undefined);
    await controls.update(admin, "aiSettings", { ...settings, revision: 3, auto: false });
    assert.equal((await rules.evaluate(args)).decision, "review");
    const create = async (slot, rawWebhook) =>
      Client.create({
        _id: id(),
        owner,
        slot,
        generation: id(),
        name: "Agent",
        origin: "https://example.org",
        redirectUri: "https://example.org/cb",
        tool: "zalo_group_send",
        binding: id(),
        zaloVersion: 1,
        grant: { issuedAt: new Date(Date.now() - 1000), refreshUntil: new Date(Date.now() + 60000) },
        zalo: {
          policyVersion: 1,
          botRef: bot._id,
          groups: [{ groupRef: target._id, alias: "Test", policy: { ...policy, rawWebhook } }]
        }
      });
    const full = await create(0, true),
      limited = await create(1, false);
    assert.equal(
      rules.schema.safeParse({ ...policy, readIncoming: false, ackIncoming: false, rawWebhook: true }).success,
      false
    );
    const access = { current: async () => true, principal: async () => ({ until: Date.now() + 10000 }) };
    const receive = require("../../services/zaloBot/links").receive;
    const accept = async (payload, token = hook) =>
      receive(
        {
          params: { botRef: bot._id },
          is: () => true,
          get: key => (key === "X-Bot-Api-Secret-Token" ? token : undefined),
          body: payload
        },
        { locals: {}, sendStatus: code => code },
        (verified, m, value) => inbox.ingest(verified, m, value, access, { count: async () => true }, payload)
      );
    const message = {
      message_id: id(),
      date: Date.now(),
      chat: { id: "room", chat_type: "GROUP" },
      from: { id: "sender", is_bot: false, display_name: "Nguyễn An" },
      text: "Xin chào"
    };
    const payload = {
      event_name: "message.text.received",
      message,
      extra: { mentions: [{ start: 0 }], opaque: "retained" }
    };
    assert.equal(await accept(payload, "not-the-key"), 403);
    assert.equal(await Event.countDocuments(), 0);
    assert.equal(await accept(payload), 200);
    await accept(payload);
    assert.equal(await Event.countDocuments(), 2);
    const list = async (client, options = {}) => {
      const name = "zalo_group_messages_list";
      return inbox.specs[name][1].parse(await inbox.call(admin, client, name, options));
    };
    const [item] = (await list(full)).messages;
    assert.deepEqual(item.rawWebhook, payload);
    assert.equal(item.senderName, "Nguyễn An");
    const [filtered] = (await list(limited)).messages;
    assert.equal(filtered.rawWebhook, undefined);
    assert.equal(filtered.senderName, null);
    assert.doesNotMatch((await Event.findById(item.messageRef).select("+body")).body, /Nguyễn|retained/);
    await inbox.call(admin, full, "zalo_group_messages_ack", { messageRefs: [item.messageRef] }, async () => true);
    assert.equal((await Event.findById(item.messageRef).select("+body")).body, undefined);
    assert.equal((await list(full, { onlyUnacknowledged: false })).messages[0].rawWebhook, undefined);
    const photo = {
      event_name: "message.photo.received",
      message: { ...message, message_id: id(), photo_url: "https://example.org/a.jpg" }
    };
    await accept(photo);
    assert.deepEqual((await list(full)).messages[0].rawWebhook, photo);
    assert.equal((await list(limited)).messages.length, 1);
    await accept({ ...payload, message: { ...message, message_id: id() }, api_token: "never" });
    assert.equal((await list(full)).messages[1].rawWebhook, undefined);
    const linked = { ...payload, message: { ...message, message_id: id(), text: "Xem https://example.org/mon" } };
    await accept(linked);
    assert.deepEqual((await list(full)).messages[2].rawWebhook, linked);
    assert.equal((await list(limited)).messages.length, 2);
    const code = { ...payload, message: { ...message, message_id: id(), text: "OTP 123456" } };
    await accept(code);
    assert.equal((await list(full)).messages.length, 3);
    full.zalo.privatePolicy = { ...policy, allowInitiate: false, rawWebhook: true, audience: "guests" };
    full.markModified("zalo");
    await full.save();
    const privateList = async () => inbox.call(admin, full, "zalo_private_messages_list", {});
    const notices = [];
    const deliveries = require("../../services/zaloBot/outbox");
    t.mock.method(require("../../services/jobQueue"), "enqueueDurable", async () => true);
    const direct = async (text, date = Date.now()) => {
      const m = { ...message, chat: { chat_type: "PRIVATE", id: "direct" }, message_id: id(), date, text };
      const outbox = {
        count: async () => true,
        record: async row => {
          if (await deliveries.record(row)) notices.push(row.payload.text);
        }
      };
      await inbox.ingest(bot, m, text, access, outbox, { event_name: "message.text.received", message: m });
    };
    await direct("First");
    assert.equal((await privateList()).messages[0].rawWebhook.message.text, "First");
    assert.deepEqual(notices, []);
    const now = Date.now();
    await direct("/ai off", now);
    full.generation = id();
    full.zalo.privatePolicy.allowReply = true;
    full.zalo.privatePolicy.privateNotice = "Hello";
    full.markModified("zalo");
    await full.save();
    await direct("/ai on", now - 1);
    await direct("Blocked", now + 1);
    assert.equal((await privateList()).messages.length, 0);
    assert.deepEqual(notices, []);
    await direct("/ai on", now + 2);
    await direct("Old", now + 1);
    await Promise.all([direct("A", now + 3), direct("B", now + 4)]);
    assert.equal((await privateList()).messages.length, 2);
    assert.deepEqual(notices, ["Hello"]);
    await direct("/ai off", now + 5);
    await direct("/ai on", now + 6);
    await direct("C", now + 7);
    assert.equal((await privateList()).messages.length, 1);
    assert.deepEqual(notices, ["Hello"]);
    await inbox.close(bot, { chat: { id: "direct" }, from: message.from });
    assert.equal((await privateList()).messages.length, 0);
    await direct("D", now + 8);
    assert.equal((await privateList()).messages.length, 1);
    assert.deepEqual(notices, ["Hello"]);
    await direct("/ai off", now + 9);
    assert.equal((await privateList()).messages.length, 0);
    assert.equal(await Event.countDocuments({ kind: "PRIVATE", body: { $exists: true } }), 0);
    await t.test("group signals are scoped, paged and independent of webhook configuration", async () => {
      const cursor = (await list(limited)).nextCursor;
      assert.throws(() => inbox.groupEvents(full, cursor));
      const row = {
        owner,
        client: limited._id,
        generation: limited.generation,
        bot: bot._id,
        target: target._id,
        kind: "GROUP",
        expires: new Date(Date.now() + 60000)
      };
      const excluded = [
        { target: id() },
        { generation: id() },
        { owner: new mongoose.Types.ObjectId() },
        { client: full._id },
        { bot: id() },
        { kind: "PRIVATE" },
        { acknowledgedAt: new Date() },
        { revokedAt: new Date() },
        { expires: new Date(0) }
      ];
      const rows = [...excluded, ...Array.from({ length: 51 }, () => ({}))].map((extra, i) => ({
        ...row,
        ...extra,
        _id: id(),
        sourceKey: id(),
        position: i + 100,
        body: "must not decrypt"
      }));
      await Event.insertMany(rows);
      const first = await inbox.groupEvents(limited, cursor)();
      assert.equal(first.events.length, 50);
      assert.equal(first.hasMore, true);
      const last = await inbox.groupEvents(limited, first.nextCursor)();
      assert.equal(last.hasMore, false);
      assert.deepEqual(
        [...first.events, ...last.events].map(e => e.messageRef),
        rows.slice(excluded.length).map(r => r._id)
      );
      assert.equal(await Event.countDocuments({ position: { $gte: 100 }, readAt: { $exists: true } }), 0);
    });
  }
);
