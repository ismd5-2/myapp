const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const AppError = require("../../services/appError");
const factory = require("../../examples/addons/telegram-bot/host");

const TOKEN = "123456789:" + "a".repeat(30);
const COMMAND = { command: "start", description: "Start", reply: "Hello" };

function memoryModel() {
  const records = new Map();
  let nextId = 0;
  const copy = value => (value === undefined ? value : structuredClone(value));
  // BSON compares numeric mixed _id values before strings; this is distinct
  // from JS's string/number coercion and from ordinary Mongo query type bracketing.
  const compare = (left, right) => {
    const a = left instanceof Date ? left.valueOf() : left;
    const b = right instanceof Date ? right.valueOf() : right;
    const typeA = typeof a === "number" ? 1 : typeof a === "string" ? 2 : 3;
    const typeB = typeof b === "number" ? 1 : typeof b === "string" ? 2 : 3;
    if (typeA !== typeB) return typeA < typeB ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const matches = (value, filter) =>
    Object.entries(filter).every(([key, expected]) => {
      if (key === "$or") return expected.some(item => matches(value, item));
      if (key === "$and") return expected.every(item => matches(value, item));
      if (key === "$expr") {
        if (expected.$lt) return compare(value[expected.$lt[0].slice(1)], expected.$lt[1]) < 0;
        return false;
      }
      if (expected && typeof expected === "object" && !Array.isArray(expected)) {
        if ("$exists" in expected) return Object.hasOwn(value, key) === expected.$exists;
        if ("$in" in expected) return expected.$in.includes(value[key]);
        if ("$ne" in expected) return value[key] !== expected.$ne;
        if ("$regex" in expected)
          return (
            typeof value[key] === "string" && new RegExp(expected.$regex, expected.$options || "").test(value[key])
          );
        if ("$lt" in expected) return compare(value[key], expected.$lt) < 0;
      }
      return compare(value[key], expected) === 0;
    });
  const query = value => {
    let result = value;
    const chain = {
      select: () => chain,
      sort: order => {
        if (Array.isArray(result)) {
          result = result.sort((a, b) => {
            for (const [key, direction] of Object.entries(order)) {
              const delta = compare(a[key], b[key]);
              if (delta) return direction * delta;
            }
            return 0;
          });
        }
        return chain;
      },
      limit: count => {
        if (Array.isArray(result)) result = result.slice(0, count);
        return chain;
      },
      lean: async () => copy(result),
      then: (resolve, reject) => Promise.resolve(copy(result)).then(resolve, reject)
    };
    return chain;
  };
  return {
    records,
    findById: id => query(records.get(id) || null),
    findOne: filter => query([...records.values()].find(value => matches(value, filter)) || null),
    exists: filter => query([...records.values()].find(value => matches(value, filter)) || null),
    find: (filter = {}) => query([...records.values()].filter(value => matches(value, filter))),
    create: async value => {
      const record = copy({ _id: String(++nextId), createdAt: new Date(), ...value });
      if (records.has(record._id)) throw Object.assign(new Error("duplicate"), { code: 11000 });
      records.set(record._id, record);
      return copy(record);
    },
    findOneAndUpdate: async (filter, update, options = {}) => {
      const previous = [...records.values()].find(value => matches(value, filter));
      if (!previous && !options.upsert) return null;
      const record = { ...(previous || filter), ...copy(update.$set || {}) };
      records.set(record._id, record);
      return copy(options.returnDocument === "after" ? record : previous || null);
    },
    updateOne: async (filter, update) => {
      const previous = [...records.values()].find(value => matches(value, filter));
      if (!previous) return { matchedCount: 0, modifiedCount: 0 };
      records.set(previous._id, { ...previous, ...copy(update.$set || {}) });
      return { matchedCount: 1, modifiedCount: 1 };
    },
    deleteOne: async filter => {
      const found = [...records.values()].find(value => matches(value, filter));
      return { deletedCount: found && records.delete(found._id) ? 1 : 0 };
    },
    deleteMany: async (filter = {}) => {
      let deletedCount = 0;
      for (const [id, value] of records) {
        if (matches(value, filter) && records.delete(id)) deletedCount++;
      }
      return { deletedCount };
    },
    init: async () => {}
  };
}

// Exercise the real HTTP routers and Bot API payloads without a database or live bot.
async function fixture(t, telegramWebhook) {
  const models = Object.fromEntries(["Settings", "Update", "Chat", "Delivery"].map(name => [name, memoryModel()]));
  const schemas = {};
  const instance = factory({
    mongoose,
    express,
    services: { AppError, telegramWebhook, audit: { record: async () => {} } },
    events: { emit: () => {} },
    model: (name, schema) => {
      assert.ok(models[name], "Unexpected model: " + name);
      schemas[name] = schema;
      return models[name];
    }
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { _id: "admin-id", role: req.get("x-role") || "admin" };
    res.apiSuccess = data => res.json({ data });
    res.apiError = (code, message) => res.status(code).json({ message });
    next();
  });
  app.use("/api", instance.api);
  app.use("/share", instance.webhook);
  app.use((error, req, res, next) =>
    res.status(error.statusCode || 500).json({ message: error.i18nKey || error.message })
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const network = global.fetch;
  const calls = [];
  const f = {
    models,
    schemas,
    calls,
    instance,
    get settings() {
      return models.Settings.records.get("bot");
    },
    update: id => [...models.Update.records.values()].find(value => (value.updateId ?? value._id) === id),
    telegram: async method => {
      if (method === "getMe")
        return { ok: true, result: { id: 555, is_bot: true, username: "testbot", first_name: "Test Bot" } };
      if (method === "getWebhookInfo") return { ok: true, result: { url: "", pending_update_count: 0 } };
      if (method === "getChatMember") return { ok: true, result: { status: "member" } };
      return { ok: true, result: { message_id: calls.length } };
    },
    http: (path, method = "GET", body, headers = {}) =>
      global.fetch(base + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
    configure: async overrides => {
      const response = await f.http("/api/settings", "PUT", {
        token: TOKEN,
        chatId: "1234",
        commands: [COMMAND],
        ...overrides
      });
      assert.equal(response.status, 200, JSON.stringify(await response.json()));
    },
    webhook: (update, headers) =>
      f.http("/share/webhook", "POST", update, {
        "x-telegram-bot-api-secret-token": f.settings.secret,
        ...headers
      })
  };
  global.fetch = async (url, options) => {
    if (String(url).startsWith("https://api.telegram.org/")) {
      const method = String(url).split("/").at(-1);
      const body = JSON.parse(options.body);
      calls.push({ method, url, body });
      const result = await f.telegram(method, body);
      return { ok: result.ok !== false, json: async () => result };
    }
    return network(url, options);
  };
  t.after(async () => {
    global.fetch = network;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return f;
}

test("a conflicting legacy identity cannot stop readiness or handle traffic, and requires a distinct bot", async t => {
  const released = [];
  let conflict = false;
  const f = await fixture(t, {
    reserve: async token => {
      if (conflict && token.split(":")[0] === TOKEN.split(":")[0]) throw new AppError(409, "telegram.conflict");
    },
    release: async token => released.push(token)
  });
  await f.configure();
  conflict = true;
  const before = structuredClone(f.settings);
  await f.instance.init();
  const value = (await (await f.http("/api/settings")).json()).data;
  assert.equal(value.ownershipConflict, true);
  assert.equal(JSON.stringify(value).includes(TOKEN), false);
  assert.equal(
    (await f.webhook({ update_id: 901, message: { chat: { id: 123, type: "private" }, text: "/start" } })).status,
    404
  );
  assert.equal((await f.http("/api/check", "POST", {})).status, 409);
  assert.equal(
    (await f.http("/api/settings", "PUT", { token: TOKEN.slice(0, -1) + "b", commands: [COMMAND] })).status,
    409
  );
  assert.equal(f.calls.length, 0);
  assert.deepEqual(f.settings, before);
  assert.equal(f.models.Update.records.size, 0);
  await f.configure({ token: TOKEN.replace("123456789", "223456789") });
  assert.deepEqual(released, []);
  assert.equal((await f.http("/api/check", "POST", {})).status, 200);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].method, "getMe");
  assert.ok(!(await (await f.http("/api/settings")).json()).data.ownershipConflict);
});
test("Telegram initialization does not suppress unexpected ownership storage failures", async t => {
  let unavailable = false;
  const f = await fixture(t, {
    reserve: async () => {
      if (unavailable) throw Error("storage");
    }
  });
  await f.configure();
  unavailable = true;
  await assert.rejects(f.instance.init(), /storage/);
});
test("Telegram addon protects settings, masks token and authenticates/deduplicates webhook", async t => {
  const f = await fixture(t);
  assert.equal((await f.http("/api/settings", "GET", undefined, { "x-role": "user" })).status, 403);
  await f.configure();
  const publicValue = await (await f.http("/api/settings")).json();
  assert.equal(publicValue.data.hasToken, true);
  assert.equal(JSON.stringify(publicValue).includes(TOKEN), false);
  assert.equal(JSON.stringify(publicValue).includes(f.settings.secret), false);
  const secret = f.settings.secret;
  await f.configure({ token: "" });
  assert.equal(f.settings.token, TOKEN);
  assert.equal(f.settings.secret, secret);
  assert.equal((await f.http("/api/settings", "PUT", { commands: [{ command: "INVALID" }] })).status, 400);
  const update = { update_id: 1, message: { from: { id: 42 }, chat: { id: 1234 }, text: "/start@testbot" } };
  assert.equal((await f.http("/share/webhook", "POST", update)).status, 404);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.webhook(update)).status, 200);
  assert.equal((await f.webhook(update)).status, 200);
  const replies = f.calls.filter(call => call.method === "sendMessage");
  assert.equal(replies.length, 1);
  assert.equal(replies[0].body.text, "Hello");
  assert.equal(
    (await f.webhook({ ...update, update_id: 2 }, { "x-telegram-bot-api-secret-token": "é".repeat(64) })).status,
    404
  );
});

test("Telegram management endpoints isolate every operation from non-admin accounts", async t => {
  const f = await fixture(t);
  const endpoints = [
    ["GET", "settings"],
    ["PUT", "settings"],
    ["POST", "check"],
    ["POST", "commands"],
    ["POST", "send"],
    ["POST", "broadcast"],
    ["POST", "chat"],
    ["POST", "moderate"],
    ["POST", "profile"],
    ["GET", "profile"],
    ["POST", "rights"],
    ["GET", "chats"],
    ["GET", "deliveries"],
    ["GET", "updates"],
    ["GET", "webhook"],
    ["POST", "webhook"],
    ["DELETE", "webhook"]
  ];
  for (const role of ["user", "moderator"]) {
    for (const [method, endpoint] of endpoints) {
      const response = await f.http("/api/" + endpoint, method, method === "GET" ? undefined : {}, { "x-role": role });
      assert.equal(response.status, 403, role + " " + method + " " + endpoint);
    }
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.models.Settings.records.size, 0);
});

test("Telegram settings reject malformed types, IDs, command configuration and bounded text", async t => {
  const f = await fixture(t);
  await f.configure();
  const invalid = [
    { token: {} },
    { token: 123 },
    { token: [TOKEN] },
    { chatId: "1e3" },
    { chatId: "-1.2" },
    { chatId: {} },
    { ownerIds: "42" },
    { ownerIds: ["-42"] },
    { ownerIds: ["1.5"] },
    { ownerIds: Array.from({ length: 51 }, (_, index) => String(index + 1)) },
    { autoReply: "false" },
    { welcomeText: "x".repeat(5000) },
    { parseMode: "markdown" },
    { commands: [COMMAND, COMMAND] },
    { commands: [{ ...COMMAND, ownerOnly: "false" }] },
    { commands: [{ ...COMMAND, description: "x".repeat(257) }] },
    { commands: [{ ...COMMAND, reply: "x".repeat(4097) }] },
    { commands: [{ ...COMMAND, buttons: [[{ text: "Open", url: "javascript:alert(1)" }]] }] }
  ];
  for (const value of invalid) {
    const response = await f.http("/api/settings", "PUT", {
      token: "",
      chatId: "1234",
      commands: [COMMAND],
      ...value
    });
    assert.equal(response.status, 400, JSON.stringify(value));
  }
  assert.equal(f.settings.token, TOKEN);
  assert.deepEqual(
    f.settings.commands.map(command => command.command),
    ["start"]
  );
  assert.equal(f.calls.length, 0);
});

test("Telegram sender preserves formatting, buttons and delivery options across text, media and polls", async t => {
  const f = await fixture(t);
  await f.configure();
  const text = {
    type: "text",
    chatId: "-1001234",
    text: "<b>Hello</b>",
    parseMode: "HTML",
    buttons: [
      [
        { text: "Website", url: "https://example.com" },
        { text: "Start", command: "start" }
      ]
    ],
    silent: true,
    protectContent: true,
    replyToMessageId: 7
  };
  assert.equal((await f.http("/api/send", "POST", text)).status, 200);
  const sent = f.calls.find(call => call.method === "sendMessage").body;
  assert.equal(sent.chat_id, "-1001234");
  assert.equal(sent.text, text.text);
  assert.equal(sent.parse_mode, "HTML");
  assert.equal(sent.disable_notification, true);
  assert.equal(sent.protect_content, true);
  assert.deepEqual(sent.reply_markup.inline_keyboard, [
    [
      { text: "Website", url: "https://example.com" },
      { text: "Start", callback_data: "command:start" }
    ]
  ]);
  assert.equal(sent.reply_parameters.message_id, 7);

  assert.equal(
    (await f.http("/api/send", "POST", { type: "photo", media: "https://example.com/photo.jpg", text: "Caption" }))
      .status,
    200
  );
  const photo = f.calls.find(call => call.method === "sendPhoto").body;
  assert.equal(photo.chat_id, "1234");
  assert.equal(photo.photo, "https://example.com/photo.jpg");
  assert.equal(photo.caption, "Caption");
  assert.equal(
    (await f.http("/api/send", "POST", { type: "document", media: "Telegram_file_123", text: "Report" })).status,
    200
  );
  assert.equal(f.calls.find(call => call.method === "sendDocument").body.document, "Telegram_file_123");
  assert.equal(
    (
      await f.http("/api/send", "POST", {
        type: "poll",
        question: "Choose a day",
        options: ["Monday", "Tuesday"],
        multipleAnswers: true,
        anonymous: false
      })
    ).status,
    200
  );
  const poll = f.calls.find(call => call.method === "sendPoll").body;
  assert.equal(poll.question, "Choose a day");
  assert.deepEqual(
    poll.options.map(option => (typeof option === "string" ? option : option.text)),
    ["Monday", "Tuesday"]
  );
  assert.equal(poll.allows_multiple_answers, true);
  assert.equal(poll.is_anonymous, false);
  const deliveries = (await (await f.http("/api/deliveries")).json()).data;
  assert.equal(deliveries.length, 4);
  assert.ok(deliveries.every(delivery => delivery.status === "sent"));
  assert.equal(JSON.stringify(deliveries).includes(TOKEN), false);
});

test("Telegram rejects invalid outbound content before making provider calls", async t => {
  const f = await fixture(t);
  await f.configure();
  const invalid = [
    { text: " " },
    { text: "x".repeat(4097) },
    { text: "Hello", chatId: "1e3" },
    { text: "Hello", chatId: 1.5 },
    { text: "Hello", chatId: Number.MAX_SAFE_INTEGER + 1 },
    { text: "Hello", silent: "false" },
    { text: "Hello", protectContent: "true" },
    { text: "Hello", replyToMessageId: -1 },
    { text: "Hello", parseMode: "Markdown" },
    { text: "Hello", buttons: [[{ text: "Open", url: "data:text/plain,hello" }]] },
    { text: "Hello", buttons: [[{ text: "Start", command: "INVALID" }]] },
    { type: "photo", media: "javascript:alert(1)" },
    { type: "document", media: "file:///etc/passwd" },
    { type: "video", media: "https://example.com/a", text: "x".repeat(1025) },
    { type: "poll", question: "Pick", options: ["Only one"] },
    { type: "poll", question: "Pick", options: Array.from({ length: 21 }, (_, index) => String(index)) },
    { type: "location", latitude: 91, longitude: 0 },
    { type: "location", latitude: 0, longitude: 181 },
    { type: "unsupported", text: "Hello" }
  ];
  for (const value of invalid) {
    const response = await f.http("/api/send", "POST", value);
    assert.equal(response.status, 400, JSON.stringify(value));
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.models.Delivery.records.size, 0);
});

test("Telegram broadcasts require explicit bounded targets and isolate partial failures", async t => {
  const f = await fixture(t);
  await f.configure();
  for (const chatIds of [undefined, [], Array.from({ length: 21 }, (_, index) => String(index + 1))]) {
    assert.equal((await f.http("/api/broadcast", "POST", { chatIds, text: "News" })).status, 400);
  }
  assert.equal(f.calls.length, 0);
  f.telegram = async (method, body) =>
    body.chat_id === "2002"
      ? { ok: false, error_code: 403, description: "Forbidden: bot was blocked" }
      : { ok: true, result: { message_id: 9 } };
  const response = await f.http("/api/broadcast", "POST", { chatIds: ["2001", "2002", "2003"], text: "News" });
  assert.equal(response.status, 200);
  const result = (await response.json()).data;
  assert.equal(result.sent, 2);
  assert.equal(result.failed, 1);
  assert.deepEqual(
    result.results.map(value => [value.chatId, value.ok]),
    [
      ["2001", true],
      ["2002", false],
      ["2003", true]
    ]
  );
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 3);
  const deliveries = [...f.models.Delivery.records.values()];
  assert.equal(deliveries.filter(delivery => delivery.status === "sent").length, 2);
  assert.equal(deliveries.filter(delivery => delivery.status === "failed").length, 1);
  f.telegram = async () => ({ ok: true, result: { message_id: 10 } });
  const retry = await f.http("/api/broadcast", "POST", {
    chatIds: result.results.filter(value => !value.ok).map(value => value.chatId),
    text: "News"
  });
  assert.equal(retry.status, 200);
  assert.equal(f.calls.filter(call => call.body.chat_id === "2001").length, 1);
  assert.equal(f.calls.filter(call => call.body.chat_id === "2002").length, 2);
  assert.equal(f.calls.filter(call => call.body.chat_id === "2003").length, 1);
});

test("Telegram moderation checks the bot's actual administrator rights for each operation", async t => {
  const f = await fixture(t);
  await f.configure();
  let chatType = "supergroup";
  let member = { status: "administrator" };
  f.telegram = async method => {
    if (method === "getMe") return { ok: true, result: { id: 555, username: "testbot" } };
    if (method === "getChat") return { ok: true, result: { id: -1001234, type: chatType, title: "Team" } };
    if (method === "getChatMember") return { ok: true, result: member };
    return { ok: true, result: true };
  };
  const operations = [
    ["pin", "can_pin_messages", "pinChatMessage", { messageId: 7 }],
    ["unpin", "can_pin_messages", "unpinChatMessage", { messageId: 7 }],
    ["delete", "can_delete_messages", "deleteMessage", { messageId: 7 }],
    ["ban", "can_restrict_members", "banChatMember", { userId: "99", untilDate: 1234567890 }],
    ["unban", "can_restrict_members", "unbanChatMember", { userId: "99" }],
    ["mute", "can_restrict_members", "restrictChatMember", { userId: "99" }],
    ["unmute", "can_restrict_members", "restrictChatMember", { userId: "99" }],
    ["promote", "can_promote_members", "promoteChatMember", { userId: "99" }],
    ["demote", "can_promote_members", "promoteChatMember", { userId: "99" }],
    ["approveJoin", "can_invite_users", "approveChatJoinRequest", { userId: "99" }],
    ["declineJoin", "can_invite_users", "declineChatJoinRequest", { userId: "99" }],
    ["invite", "can_invite_users", "createChatInviteLink", {}],
    ["title", "can_change_info", "setChatTitle", { title: "Updated team" }],
    ["description", "can_change_info", "setChatDescription", { description: "Updated description" }]
  ];
  for (const [action, permission, method, values] of operations) {
    const payload = { chatId: "-1001234", action, ...values };
    member = { status: "administrator", [permission]: false };
    const before = f.calls.filter(call => call.method === method).length;
    assert.equal((await f.http("/api/moderate", "POST", payload)).status, 400, action + " denied");
    assert.equal(f.calls.filter(call => call.method === method).length, before, action + " must not execute");
    member = { status: "administrator", [permission]: true };
    assert.equal((await f.http("/api/moderate", "POST", payload)).status, 200, action + " permitted");
    const call = f.calls.filter(value => value.method === method).at(-1);
    assert.equal(call.body.chat_id, "-1001234");
    if (values.userId) assert.equal(call.body.user_id, values.userId);
    if (action === "promote") {
      assert.equal(call.body.can_promote_members, true);
      assert.equal(call.body.can_delete_messages, false);
    }
    if (action === "demote") assert.equal(call.body.can_promote_members, false);
    if (action === "unban") assert.equal(call.body.only_if_banned, true);
  }
  assert.ok(f.calls.filter(call => call.method === "getChatMember").every(call => call.body.user_id === 555));
  chatType = "channel";
  member = { status: "administrator", can_pin_messages: true, can_edit_messages: false };
  assert.equal(
    (await f.http("/api/moderate", "POST", { chatId: "-1001234", action: "pin", messageId: 8 })).status,
    400
  );
  member.can_edit_messages = true;
  assert.equal(
    (await f.http("/api/moderate", "POST", { chatId: "-1001234", action: "pin", messageId: 8 })).status,
    200
  );
});

test("Telegram moderation validates identifiers and bounded fields before provider calls", async t => {
  const f = await fixture(t);
  await f.configure();
  const invalid = [
    { action: "delete", messageId: 0 },
    { action: "delete", messageId: Number.MAX_SAFE_INTEGER + 1 },
    { action: "ban", userId: "-42" },
    { action: "approveJoin", userId: "1.5" },
    { action: "mute", userId: "42", untilDate: 1.5 },
    { action: "pin", messageId: 7, untilDate: 1 },
    { action: "title", title: "x".repeat(129) },
    { action: "description", description: "x".repeat(256) },
    { action: "unknown" }
  ];
  for (const value of invalid) {
    assert.equal(
      (await f.http("/api/moderate", "POST", { chatId: "-1001234", ...value })).status,
      400,
      JSON.stringify(value)
    );
  }
  assert.equal(f.calls.length, 0);
});

test("Telegram maximum-rights requests distinguish group and channel suggestions from actual access", async t => {
  const f = await fixture(t);
  await f.configure();
  const response = await f.http("/api/rights", "POST", {});
  assert.equal(response.status, 200);
  const requests = f.calls.filter(call => call.method === "setMyDefaultAdministratorRights");
  assert.equal(requests.length, 2);
  const group = requests.find(call => call.body.for_channels === false).body.rights;
  const channel = requests.find(call => call.body.for_channels === true).body.rights;
  assert.equal(group.is_anonymous, false);
  assert.equal(group.can_pin_messages, true);
  assert.equal(group.can_manage_topics, true);
  assert.equal(group.can_restrict_members, true);
  assert.equal(channel.can_post_messages, true);
  assert.equal(channel.can_edit_messages, true);
  assert.equal(channel.can_manage_direct_messages, true);
  assert.equal(
    (await f.http("/api/moderate", "POST", { action: "delete", chatId: "-1001234", messageId: 7 })).status,
    400
  );
  assert.equal(f.calls.filter(call => call.method === "deleteMessage").length, 0);
});

test("Telegram profile and command publishing validate completely before external mutation", async t => {
  const f = await fixture(t);
  await f.configure({ commands: [{ ...COMMAND, ownerOnly: true, buttons: [[{ text: "Start", command: "start" }]] }] });
  assert.equal((await f.http("/api/profile", "POST", { name: "Valid", description: "x".repeat(513) })).status, 400);
  assert.equal((await f.http("/api/profile", "POST", {})).status, 400);
  assert.equal((await f.http("/api/profile", "POST", { shortDescription: "x".repeat(121) })).status, 400);
  assert.equal(f.calls.length, 0);
  const response = await f.http("/api/profile", "POST", {
    name: "Team Bot",
    description: "About us",
    shortDescription: "Team"
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.updated, ["name", "description", "shortDescription"]);
  assert.deepEqual(
    f.calls.map(call => [call.method, call.body]),
    [
      ["setMyName", { name: "Team Bot" }],
      ["setMyDescription", { description: "About us" }],
      ["setMyShortDescription", { short_description: "Team" }]
    ]
  );
  assert.equal((await f.http("/api/commands", "POST", {})).status, 200);
  assert.deepEqual(f.calls.find(call => call.method === "setMyCommands").body.commands, [
    { command: "start", description: "Start" }
  ]);
});

test("Telegram owner commands authorize the sender rather than the chat or channel identity", async t => {
  const f = await fixture(t);
  await f.configure({ ownerIds: ["42"], commands: [{ ...COMMAND, ownerOnly: true, reply: "Private reply" }] });
  const updates = [
    { update_id: 1, message: { from: { id: 99 }, chat: { id: 42 }, text: "/start" } },
    { update_id: 2, message: { from: { id: 42 }, chat: { id: -1001234 }, text: "/start" } },
    { update_id: 3, message: { sender_chat: { id: -1001234 }, chat: { id: 42 }, text: "/start" } },
    { update_id: 4, channel_post: { chat: { id: 42 }, text: "/start" } },
    {
      update_id: 5,
      callback_query: { id: "denied", from: { id: 99 }, message: { chat: { id: 42 } }, data: "command:start" }
    },
    {
      update_id: 6,
      callback_query: { id: "allowed", from: { id: 42 }, message: { chat: { id: -1001234 } }, data: "command:start" }
    },
    { update_id: 7, message: { from: { id: 42 }, chat: { id: -1001234 }, text: "/start@OtherBot" } },
    { update_id: 8, message: { from: { id: 42 }, chat: { id: -1001234 }, text: "/START@TESTBOT argument" } }
  ];
  for (const update of updates) assert.equal((await f.webhook(update)).status, 200);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 3);
  assert.ok(f.calls.filter(call => call.method === "sendMessage").every(call => call.body.chat_id === "-1001234"));
  assert.deepEqual(
    f.calls.filter(call => call.method === "answerCallbackQuery").map(call => call.body.callback_query_id),
    ["denied", "allowed"]
  );
  for (const id of [1, 3, 5]) assert.equal(f.update(id).status, "denied");
  assert.equal(f.update(4).status, "ignored");
  assert.equal(f.update(7).status, "ignored");
  assert.equal(f.calls.filter(call => call.method === "getMe").length, 1);
});

test("Telegram callbacks acknowledge unknown data and discover chats from media and membership updates", async t => {
  const f = await fixture(t);
  await f.configure();
  const updates = [
    {
      update_id: 1,
      message: {
        from: { id: 42 },
        chat: { id: 1234, type: "private", first_name: "Alice" },
        photo: [{ file_id: "image" }],
        caption: "Photo"
      }
    },
    {
      update_id: 2,
      my_chat_member: {
        chat: { id: -1002222, type: "supergroup", title: "Team" },
        from: { id: 42 },
        new_chat_member: { status: "administrator" }
      }
    },
    {
      update_id: 3,
      channel_post: { chat: { id: -1003333, type: "channel", title: "Updates" }, document: { file_id: "file" } }
    },
    {
      update_id: 4,
      callback_query: {
        id: "unknown",
        from: { id: 99 },
        message: { chat: { id: -1004444, type: "supergroup", title: "Buttons" } },
        data: "unsupported"
      }
    },
    {
      update_id: 5,
      callback_query: { id: "inline", from: { id: 99 }, inline_message_id: "inline-id", data: "command:start" }
    }
  ];
  for (const update of updates) assert.equal((await f.webhook(update)).status, 200);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 0);
  assert.deepEqual(
    f.calls.filter(call => call.method === "answerCallbackQuery").map(call => call.body.callback_query_id),
    ["unknown", "inline"]
  );
  const chats = (await (await f.http("/api/chats")).json()).data;
  assert.equal(chats.length, 4);
  assert.equal(chats.find(chat => chat.chatId === "-1002222").botStatus, "administrator");
  assert.equal(chats.find(chat => chat.chatId === "1234").title, "Alice");
  assert.equal(f.update(1).text, "Photo");
  assert.equal(f.update(3).type, "channel_post");
  assert.equal((await f.webhook({ update_id: -1 })).status, 400);
  assert.equal((await f.webhook({ update_id: Number.MAX_SAFE_INTEGER + 1 })).status, 400);
});

test("Telegram webhook failures and status-write failures stay claimed and never repeat side effects", async t => {
  const f = await fixture(t);
  await f.configure({ commands: [{ ...COMMAND, buttons: [[{ text: "Start", command: "start" }]] }] });
  const defaultTelegram = f.telegram;
  f.telegram = async (method, body) =>
    method === "sendMessage"
      ? { ok: false, error_code: 403, description: "Forbidden " + TOKEN + " " + f.settings.secret }
      : defaultTelegram(method, body);
  const update = {
    update_id: 1,
    callback_query: { id: "failed", from: { id: 42 }, message: { chat: { id: 1234 } }, data: "command:start" }
  };
  assert.equal((await f.webhook(update)).status, 200);
  assert.equal((await f.webhook(update)).status, 200);
  assert.equal(f.calls.filter(call => call.method === "answerCallbackQuery").length, 1);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 1);
  assert.equal(f.update(1).status, "failed");
  assert.equal([...f.models.Delivery.records.values()][0].status, "failed");
  const history = await (await f.http("/api/updates")).json();
  assert.equal(JSON.stringify(history).includes(TOKEN), false);
  assert.equal(JSON.stringify(history).includes(f.settings.secret), false);
  f.telegram = defaultTelegram;
  f.models.Update.updateOne = async () => {
    throw new Error("status storage unavailable");
  };
  const successful = { update_id: 2, message: { from: { id: 42 }, chat: { id: 1234 }, text: "/start" } };
  assert.equal((await f.webhook(successful)).status, 200);
  assert.equal((await f.webhook(successful)).status, 200);
  assert.equal(f.calls.filter(call => call.method === "sendMessage").length, 2);
  assert.ok(f.update(2));
});

test("Telegram bot-token rotation clears bot-specific history and invalidates the previous webhook secret", async t => {
  const f = await fixture(t);
  await f.configure();
  const update = { update_id: 1, message: { from: { id: 42 }, chat: { id: 1234 }, text: "/start@testbot" } };
  assert.equal((await f.webhook(update)).status, 200);
  assert.equal(f.models.Update.records.size, 1);
  assert.equal(f.models.Chat.records.size, 1);
  assert.equal(f.models.Delivery.records.size, 1);
  const oldSecret = f.settings.secret;
  const nextToken = "987654321:" + "b".repeat(30);
  await f.configure({ token: nextToken });
  assert.notEqual(f.settings.secret, oldSecret);
  for (const name of ["Update", "Chat", "Delivery"]) assert.equal(f.models[name].records.size, 0, name);
  assert.equal((await f.webhook(update, { "x-telegram-bot-api-secret-token": oldSecret })).status, 404);
  assert.equal((await f.webhook(update)).status, 200);
  assert.equal(f.calls.filter(call => call.method === "getMe").length, 2);
  assert.ok(f.calls.at(-1).url.includes(nextToken));
  await f.instance.init();
  await f.instance.removeData();
  for (const model of Object.values(f.models)) assert.equal(model.records.size, 0);
});

test("Telegram owner-only authorization rejects malformed sender IDs and anonymous group senders", async t => {
  const f = await fixture(t);
  await f.configure({ ownerIds: ["42"], commands: [{ ...COMMAND, ownerOnly: true }] });
  const senders = [[42], "42", {}, 42.5, Number.MAX_SAFE_INTEGER + 1, -42];
  for (const [index, id] of senders.entries()) {
    assert.equal(
      (await f.webhook({ update_id: index + 1, message: { from: { id }, chat: { id: 1234 }, text: "/start" } })).status,
      200
    );
    assert.equal(f.update(index + 1).status, "denied");
  }
  assert.equal(
    (
      await f.webhook({
        update_id: 20,
        message: { from: { id: 42 }, sender_chat: { id: -1001234 }, chat: { id: 1234 }, text: "/start" }
      })
    ).status,
    200
  );
  assert.equal(f.update(20).status, "denied");
  assert.equal(f.calls.length, 0);
});

test("Telegram rate limits stop a broadcast and ambiguous network failures are never automatically retried", async t => {
  const f = await fixture(t);
  await f.configure();
  f.telegram = async () => ({
    ok: false,
    error_code: 429,
    description: "Too Many Requests",
    parameters: { retry_after: 5 }
  });
  const response = await f.http("/api/broadcast", "POST", { chatIds: ["1001", "1002", "1003"], text: "Notice" });
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.sent, 0);
  assert.equal(data.failed, 3);
  assert.equal(f.calls.length, 1);
  assert.equal(data.results[0].error.retryAfter, 5);
  assert.match(data.results[1].error.description, /Not sent/);
  assert.equal(f.models.Delivery.records.size, 3);
  f.telegram = async () => {
    throw new Error("network unavailable");
  };
  const send = await f.http("/api/send", "POST", { text: "Notice" });
  assert.equal(send.status, 502);
  assert.match((await send.json()).message, /may already have completed/);
  assert.equal(f.calls.length, 2);
});

test("Telegram private-chat pin and deletion use provider rules without group administrator requirements", async t => {
  const f = await fixture(t);
  await f.configure();
  f.telegram = async method => {
    if (method === "getMe") return { ok: true, result: { id: 555, username: "testbot" } };
    if (method === "getChat") return { ok: true, result: { id: 1234, type: "private", first_name: "Alice" } };
    if (method === "getChatMember") return { ok: true, result: { status: "member" } };
    return { ok: true, result: true };
  };
  for (const action of ["pin", "unpin", "delete"]) {
    assert.equal((await f.http("/api/moderate", "POST", { action, chatId: "1234", messageId: 7 })).status, 200);
  }
  assert.equal(
    f.calls.filter(call => ["pinChatMessage", "unpinChatMessage", "deleteMessage"].includes(call.method)).length,
    3
  );
});

test("Telegram chat inspection rejects invalid explicit IDs and exposes actual safe capabilities", async t => {
  const f = await fixture(t);
  await f.configure();
  for (const chatId of [false, null, 0, "0", "-0", {}, "1e3"]) {
    assert.equal((await f.http("/api/chat", "POST", { chatId })).status, 400, JSON.stringify(chatId));
  }
  assert.equal(f.calls.length, 0);
  f.telegram = async method => {
    if (method === "getMe")
      return {
        ok: true,
        result: { id: 555, username: "testbot", can_read_all_group_messages: true, unexpected_secret: TOKEN }
      };
    if (method === "getChat")
      return {
        ok: true,
        result: {
          id: -1001234,
          type: "supergroup",
          title: "Team",
          invite_link: "private",
          permissions: { can_send_messages: true, unknown: true }
        }
      };
    if (method === "getChatMember")
      return {
        ok: true,
        result: {
          status: "administrator",
          can_delete_messages: true,
          unknown: "private",
          user: { id: 555, username: "testbot" }
        }
      };
    return { ok: true, result: 12 };
  };
  const check = await (await f.http("/api/check", "POST", {})).json();
  assert.equal(check.data.can_read_all_group_messages, true);
  assert.equal(check.data.unexpected_secret, undefined);
  const response = await f.http("/api/chat", "POST", { chatId: "-1001234" });
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.memberCount, 12);
  assert.equal(data.member.can_delete_messages, true);
  assert.deepEqual(data.chat.permissions, { can_send_messages: true });
  assert.equal(data.member.unknown, undefined);
  assert.equal(data.chat.invite_link, undefined);
  assert.equal(f.calls.find(call => call.method === "getChatMember").body.user_id, 555);
});

test("Telegram webhook setup subscribes to interactive and chat lifecycle updates and hides operational secrets", async t => {
  const f = await fixture(t);
  await f.configure();
  const previousUrl = process.env.APP_URL;
  t.after(() => {
    if (previousUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousUrl;
  });
  process.env.APP_URL = "http://example.com";
  assert.equal((await f.http("/api/webhook", "POST", {})).status, 400);
  assert.equal(f.calls.length, 0);
  process.env.APP_URL = "https://example.com";
  assert.equal((await f.http("/api/webhook", "POST", {})).status, 200);
  const registration = f.calls.find(call => call.method === "setWebhook").body;
  assert.equal(registration.url, "https://example.com/share/telegram-bot/webhook");
  assert.equal(registration.secret_token, f.settings.secret);
  for (const type of [
    "message",
    "callback_query",
    "my_chat_member",
    "chat_member",
    "channel_post",
    "chat_join_request"
  ])
    assert.ok(registration.allowed_updates.includes(type));
  f.telegram = async () => ({
    ok: true,
    result: {
      url: "https://user:password@example.com/webhook?token=" + TOKEN + "#private",
      pending_update_count: 3,
      last_error_message: "Secret " + TOKEN,
      last_error_date: 123
    }
  });
  const information = await (await f.http("/api/webhook")).json();
  assert.equal(information.data.url, "https://example.com/webhook");
  assert.equal(information.data.pending, 3);
  assert.equal(information.data.lastErrorAt, 123);
  assert.equal(JSON.stringify(information).includes(TOKEN), false);
  assert.equal(JSON.stringify(information).includes("password"), false);
  f.telegram = async () => ({
    ok: true,
    result: { url: "https://example.com/api/integrations/telegram/webhook/private" }
  });
  assert.equal((await (await f.http("/api/webhook")).json()).data.url, "");
  for (const method of ["POST", "DELETE"]) assert.equal((await f.http("/api/webhook", method, {})).status, 400);
  assert.equal(f.calls.filter(c => c.method === "setWebhook").length, 1);
  assert.equal(
    f.calls.some(c => c.method === "deleteWebhook"),
    false
  );
});

test("Telegram old in-flight webhooks cannot write history or state into a replacement bot", async t => {
  const f = await fixture(t);
  await f.configure();
  let signalStarted;
  let releaseOld;
  const started = new Promise(resolve => {
    signalStarted = resolve;
  });
  const blocked = new Promise(resolve => {
    releaseOld = resolve;
  });
  t.after(() => releaseOld());
  let firstCallback = true;
  f.telegram = async method => {
    if (method === "answerCallbackQuery" && firstCallback) {
      firstCallback = false;
      signalStarted();
      await blocked;
    }
    return { ok: true, result: { message_id: 9 } };
  };
  const callback = chatId => ({
    update_id: 77,
    callback_query: {
      id: "race",
      from: { id: 42 },
      message: { chat: { id: chatId, type: "private" } },
      data: "command:start"
    }
  });
  const oldRequest = f.webhook(callback(1001));
  await started;
  await f.configure({ token: "987654321:" + "b".repeat(30) });
  assert.equal((await f.webhook(callback(2002))).status, 200);
  releaseOld();
  assert.equal((await oldRequest).status, 200);
  const chats = (await (await f.http("/api/chats")).json()).data;
  const updates = (await (await f.http("/api/updates")).json()).data;
  const deliveries = (await (await f.http("/api/deliveries")).json()).data;
  assert.deepEqual(
    chats.map(chat => chat.chatId),
    ["2002"]
  );
  assert.deepEqual(
    updates.map(update => [update._id, update.chatId, update.status]),
    [[77, "2002", "processed"]]
  );
  assert.deepEqual(
    deliveries.map(delivery => delivery.chatId),
    ["2002"]
  );
  assert.equal(f.models.Chat.records.size, 2);
  assert.equal(f.models.Delivery.records.size, 2);
});

test("Telegram upgrade preserves deduplication for legacy update IDs", async t => {
  const f = await fixture(t);
  await f.configure();
  await f.models.Update.create({ _id: 77, chatId: "1234", text: "/start", status: "processed" });
  await f.models.Chat.create({ _id: "1234", type: "private", title: "Legacy chat" });
  assert.equal(
    (await f.webhook({ update_id: 77, message: { from: { id: 42 }, chat: { id: 1234 }, text: "/start" } })).status,
    200
  );
  assert.equal(f.calls.length, 0);
  const updates = (await (await f.http("/api/updates")).json()).data;
  const chats = (await (await f.http("/api/chats")).json()).data;
  assert.equal(updates.length, 1);
  assert.equal(updates[0]._id, 77);
  assert.equal(chats[0].chatId, "1234");
});

test("Telegram generation schemas retain legacy numeric IDs when Mongoose casts compatibility queries", async t => {
  const f = await fixture(t);
  const isolatedMongoose = new mongoose.Mongoose();
  for (const name of ["Update", "Chat"]) assert.equal(f.schemas[name].path("_id").instance, "Mixed");
  const Update = isolatedMongoose.model("TelegramUpdateCompatibility", f.schemas.Update);
  const legacy = Update.findOne({ _id: 77, generation: { $exists: false } });
  legacy.cast(Update);
  assert.equal(legacy.getFilter()._id, 77);
  const current = Update.findOne({ _id: "generation:77" });
  current.cast(Update);
  assert.equal(current.getFilter()._id, "generation:77");
  const oldDocument = new Update({ _id: 77 });
  const currentDocument = new Update({ _id: "generation:77" });
  assert.equal(oldDocument._id, 77);
  assert.equal(currentDocument._id, "generation:77");
});

test("Telegram canonical destinations prevent duplicate broadcasts and reserve the built-in command names", async t => {
  const f = await fixture(t);
  await f.configure();
  for (const chatIds of [["1234", "001234"], ["-001234", "-1234"], ["@TeamChannel", "@teamchannel"], ["0"], ["-0"]]) {
    assert.equal((await f.http("/api/broadcast", "POST", { chatIds, text: "Notice" })).status, 400);
  }
  for (const command of ["id", "bot_status"]) {
    const response = await f.http("/api/settings", "PUT", { commands: [{ ...COMMAND, command }] });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).message, "telegramBot.reservedCommand");
  }
  assert.equal(f.calls.length, 0);
  assert.equal((await f.http("/api/send", "POST", { chatId: "001234", text: "Notice" })).status, 200);
  assert.equal(f.calls[0].body.chat_id, "1234");
});

test("Telegram delivery cursor reads beyond 100 rows without duplicates, keeping old API", async t => {
  const f = await fixture(t);
  await f.configure();
  const records = f.models.Delivery.records;
  const hex = value => value.toString(16).padStart(24, "0");
  for (let i = 1; i <= 123; i++) {
    const key = hex(i);
    records.set(key, {
      _id: key,
      chatId: "1234",
      type: "text",
      status: "sent",
      messageId: i,
      createdAt: new Date(Date.UTC(2026, 9, 18, 2, 0, i))
    });
  }
  const legacy = await (await f.http("/api/deliveries")).json();
  assert.equal(legacy.data.length, 100);
  const all = [];
  let cursor;
  do {
    const suffix = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const response = await f.http("/api/deliveries?limit=10" + suffix);
    assert.equal(response.status, 200);
    const page = (await response.json()).data;
    assert.ok(page.items.length <= 10);
    assert.ok(page.items.every(item => !Object.hasOwn(item, "token")));
    all.push(...page.items.map(item => String(item._id)));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(
    all,
    Array.from({ length: 123 }, (_, i) => hex(123 - i))
  );
  assert.equal(new Set(all).size, 123);
});

test("Telegram delivery cursor handles newer messages, generation isolation and malformed inputs", async t => {
  const f = await fixture(t);
  await f.configure();
  const records = f.models.Delivery.records;
  const hex = value => value.toString(16).padStart(24, "0");
  for (let i = 1; i <= 24; i++)
    records.set(hex(i), { _id: hex(i), chatId: "1234", status: "sent", createdAt: new Date() });
  records.set(hex(300), { _id: hex(300), generation: "other-bot", chatId: "bad", status: "failed" });
  const first = (await (await f.http("/api/deliveries?limit=10")).json()).data;
  records.set(hex(25), { _id: hex(25), chatId: "1234", status: "sent", createdAt: new Date() });
  const second = (await (await f.http("/api/deliveries?limit=10&cursor=" + first.nextCursor)).json()).data;
  assert.deepEqual(
    second.items.map(item => String(item._id)),
    Array.from({ length: 10 }, (_, i) => hex(14 - i))
  );
  assert.equal(
    second.items.some(item => item.chatId === "bad"),
    false
  );
  for (const query of ["?limit=0", "?limit=101", "?limit=1.5", "?limit=abc", "?cursor=bad", "?limit=10&cursor=1234"])
    assert.equal((await f.http("/api/deliveries" + query)).status, 400);
  assert.equal((await f.http("/api/deliveries?limit=10", "GET", undefined, { "x-role": "user" })).status, 403);
});

test("Telegram delivery frontend uses server 80% Infinite Scroll with cleanup", () => {
  const fs = require("node:fs");
  const source = fs.readFileSync("examples/addons/telegram-bot/ui.js", "utf8");
  assert.match(source, /\/deliveries\?" \+ query\.toString\(\)/);
  assert.match(source, /const helper = App\.infiniteTable\(\{/);
  assert.match(source, /threshold: 0\.8/);
  assert.match(source, /deliveryGeneration \+= 1/);
  assert.match(source, /tables\.get\("\[data-bot-deliveries\]"\)\?\.destroy\(\)/);
  assert.match(source, /await helper\.check\(true\)/);
});

test("Telegram update cursor traverses mixed legacy numeric/new string IDs without losing tied timestamps", async t => {
  const crypto = require("node:crypto");
  const f = await fixture(t);
  await f.configure();
  const current = crypto
    .createHash("sha256")
    .update(f.settings.secret || f.settings.token)
    .digest("hex");
  const entries = [];
  for (let i = 1; i <= 127; i++) {
    const old = i % 3 === 0;
    const id = old ? i : `${current}:${i}`;
    const createdAt = new Date(Date.UTC(2026, 9, 18, 7, 0, -Math.floor(i / 3)));
    f.models.Update.records.set(id, {
      _id: id,
      ...(old ? {} : { generation: current, updateId: i }),
      createdAt,
      chatId: "1234",
      status: "processed",
      text: i === 1 ? "token " + TOKEN : "received " + i
    });
    entries.push({ id, createdAt });
  }
  // Another bot generation must never be returned, even when it is newer.
  f.models.Update.records.set("other:900", {
    _id: "other:900",
    generation: "other",
    updateId: 900,
    createdAt: new Date("2026-10-19T00:00:00.000Z"),
    text: "foreign generation"
  });
  const legacy = await (await f.http("/api/updates")).json();
  assert.ok(Array.isArray(legacy.data));
  assert.equal(legacy.data.length, 100);
  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const query = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const response = await f.http("/api/updates?limit=10" + query);
    assert.equal(response.status, 200);
    const page = (await response.json()).data;
    assert.ok(page.items.length <= 10);
    assert.equal(JSON.stringify(page).includes(TOKEN), false);
    assert.ok(page.items.every(item => item._id !== 900));
    seen.push(...page.items.map(item => item._id));
    cursor = page.nextCursor;
    pages++;
    assert.ok(pages <= 14, "cursor must progress until exhausted");
  } while (cursor);
  assert.equal(seen.length, 127);
  assert.equal(new Set(seen).size, 127);
  assert.deepEqual(
    seen,
    entries
      .sort(
        (a, b) =>
          b.createdAt - a.createdAt ||
          (typeof a.id === "string" && typeof b.id === "number"
            ? -1
            : typeof a.id === "number" && typeof b.id === "string"
              ? 1
              : String(b.id).localeCompare(String(a.id)))
      )
      .map(x => (typeof x.id === "number" ? x.id : Number(x.id.split(":")[1])))
  );
});

test("Telegram update cursor ignores concurrent newer entries and rejects tampering", async t => {
  const f = await fixture(t);
  await f.configure();
  const records = f.models.Update.records;
  for (let i = 1; i <= 24; i++)
    records.set(i, {
      _id: i,
      status: "processed",
      chatId: "1234",
      createdAt: new Date(Date.UTC(2026, 9, 18, 7, 0, -i))
    });
  const first = (await (await f.http("/api/updates?limit=10")).json()).data;
  records.set(25, { _id: 25, chatId: "1234", createdAt: new Date("2026-10-18T09:00:00.000Z") });
  const second = (await (await f.http("/api/updates?limit=10&cursor=" + first.nextCursor)).json()).data;
  assert.deepEqual(
    second.items.map(x => x._id),
    Array.from({ length: 10 }, (_, i) => 11 + i)
  );
  for (const q of [
    "?limit=0",
    "?limit=101",
    "?limit=1.5",
    "?limit=oops",
    "?cursor=bad",
    "?cursor=" + Buffer.from(JSON.stringify({ at: "2026-10-18T00:00:00.000Z", id: {} })).toString("base64url"),
    "?cursor=" + Buffer.from(JSON.stringify({ at: "2026-10-18T00:00:00.000Z", id: "bad" })).toString("base64url")
  ])
    assert.equal((await f.http("/api/updates" + q)).status, 400);
  assert.equal((await f.http("/api/updates?limit=10", "GET", undefined, { "x-role": "user" })).status, 403);
});

test("Telegram update UI uses 80% server pagination and cleans observers", () => {
  const fs = require("node:fs");
  const ui = fs.readFileSync("examples/addons/telegram-bot/ui.js", "utf8");
  assert.match(ui, /request\("\/updates\?" \+ query\.toString\(\)\)/);
  assert.match(ui, /tables\.get\("\[data-bot-updates\]"\)\?\.destroy\(\)/);
  assert.match(ui, /let updatesGeneration = 0/);
  assert.match(ui, /updatesGeneration \+= 1/);
  assert.ok((ui.match(/threshold: 0\.8/g) || []).length >= 2);
  assert.match(ui, /await helper\.check\(true\)/);
  assert.equal(require("../../examples/addons/telegram-bot/addon.json").version, "1.9.0");
});

test("Telegram chat cursor traverses 127 mixed-ID records without duplicates at tied times", async t => {
  const crypto = require("node:crypto");
  const f = await fixture(t);
  await f.configure();
  const gen = crypto
    .createHash("sha256")
    .update(f.settings.secret || f.settings.token)
    .digest("hex");
  const rows = [];
  for (let i = 1; i <= 127; i++) {
    const legacy = i % 4 === 0;
    const id = legacy ? i : gen + ":" + i;
    const lastSeenAt = new Date(Date.UTC(2026, 9, 18, 7, 0, -Math.floor(i / 3)));
    const record = {
      _id: id,
      ...(legacy ? {} : { generation: gen }),
      chatId: String(i),
      title: "Chat " + String(i).padStart(3, "0"),
      username: "group_" + i,
      type: "group",
      lastSeenAt
    };
    f.models.Chat.records.set(id, record);
    rows.push(record);
  }
  f.models.Chat.records.set("another:2", {
    _id: "another:2",
    generation: "another",
    chatId: "foreign",
    lastSeenAt: new Date("2026-10-19T00:00:00Z")
  });
  const legacy = (await (await f.http("/api/chats")).json()).data;
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 100);
  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const response = await f.http("/api/chats?limit=10" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
    assert.equal(response.status, 200);
    const page = (await response.json()).data;
    assert.ok(page.items.length <= 10);
    assert.equal(
      page.items.some(item => item.chatId === "foreign"),
      false
    );
    seen.push(...page.items.map(item => item.chatId));
    cursor = page.nextCursor;
    pages++;
    assert.ok(pages <= 14);
  } while (cursor);
  const bsonCmp = (a, b) => {
    if (typeof a !== typeof b) return typeof a === "string" ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const expected = rows.sort((a, b) => b.lastSeenAt - a.lastSeenAt || -bsonCmp(a._id, b._id)).map(item => item.chatId);
  assert.deepEqual(seen, expected);
  assert.equal(seen.length, 127);
  assert.equal(new Set(seen).size, 127);
  assert.ok(
    f.schemas.Chat.indexes().some(([spec]) => spec.generation === 1 && spec.lastSeenAt === -1 && spec._id === -1)
  );
});

test("Telegram chat search finds older recipients and escapes regex, while preserving generation boundaries", async t => {
  const f = await fixture(t);
  await f.configure();
  const chats = f.models.Chat.records;
  for (let i = 1; i <= 125; i++)
    chats.set(i, {
      _id: i,
      chatId: "-100" + i,
      title: "Store " + i,
      username: "shop_" + i,
      lastSeenAt: new Date(Date.UTC(2026, 9, 18, 7, 0, -i))
    });
  chats.set(999, { _id: 999, generation: "other", chatId: "-100999", title: "Store 999", lastSeenAt: new Date() });
  const first = (await (await f.http("/api/chats?limit=10&search=Store%2012")).json()).data;
  assert.equal(first.items.length, 7);
  assert.ok(first.items.every(item => item.title.startsWith("Store 12")));
  const byId = (await (await f.http("/api/chats?limit=10&search=-100125")).json()).data;
  assert.deepEqual(
    byId.items.map(item => item.chatId),
    ["-100125"]
  );
  const username = (await (await f.http("/api/chats?search=%40shop_123&limit=10")).json()).data;
  assert.deepEqual(
    username.items.map(item => item.chatId),
    ["-100123"]
  );
  const injection = (await (await f.http("/api/chats?search=.*&limit=10")).json()).data;
  assert.equal(injection.items.length, 0);
});

test("Telegram chat cursor ignores newer insertions and rejects invalid paging", async t => {
  const f = await fixture(t);
  await f.configure();
  const records = f.models.Chat.records;
  for (let i = 1; i <= 24; i++)
    records.set(i, {
      _id: i,
      chatId: String(i),
      type: "private",
      lastSeenAt: new Date(Date.UTC(2026, 9, 18, 7, 0, -i))
    });
  const first = (await (await f.http("/api/chats?limit=10")).json()).data;
  records.set(25, { _id: 25, chatId: "25", lastSeenAt: new Date("2026-10-19T01:00:00Z") });
  const second = (await (await f.http("/api/chats?limit=10&cursor=" + first.nextCursor)).json()).data;
  assert.deepEqual(
    second.items.map(item => item.chatId),
    Array.from({ length: 10 }, (_, i) => String(11 + i))
  );
  for (const value of [
    "?limit=0",
    "?limit=101",
    "?limit=1.5",
    "?limit=abc",
    "?cursor=bad",
    "?search=" + "x".repeat(101),
    "?cursor=" + Buffer.from('{"at":"2026-10-18T00:00:00.000Z","id":{}}').toString("base64url")
  ])
    assert.equal((await f.http("/api/chats" + value)).status, 400, value.slice(0, 50));
  assert.equal((await f.http("/api/chats?limit=10", "GET", undefined, { "x-role": "user" })).status, 403);
});

test("Telegram broadcast selection shares both 80% chat pagers and survives re-render", () => {
  const fs = require("node:fs");
  const ui = fs.readFileSync("examples/addons/telegram-bot/ui.js", "utf8");
  const view = fs.readFileSync("examples/addons/telegram-bot/views/admin.ejs", "utf8");
  assert.match(ui, /const selected = new Set\(\)/);
  assert.match(ui, /\[\.\.\.selected, \.\.\.ids\(composer\.elements\.chatIds\.value\)\]/);
  assert.match(ui, /chatTargets = \["\[data-bot-targets\]", "\[data-bot-chats\]"\]/);
  assert.match(ui, /const loadMore = async \(\) => \{/);
  assert.match(ui, /chatPending = pending/);
  assert.match(ui, /chatHelpers\.set\(selector, helper\)/);
  assert.match(ui, /threshold: 0\.8/);
  assert.match(ui, /checkbox\.checked = selected\.has/);
  assert.match(ui, /syncChatChecks\(\)/);
  assert.match(ui, /if \(!force && signature === chatSignature && chatHelpers\.size\) return;/);
  assert.match(ui, /for \(const helper of chatHelpers\.values\(\)\) helper\.destroy\(\)/);
  assert.equal((view.match(/data-bot-chat-filter/g) || []).length, 2);
  assert.equal(require("../../examples/addons/telegram-bot/addon.json").version, "1.9.0");
});
