"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { schema, record, valid, prepare, risk, allowed, same } = require("../../services/telegramBot/api/catalog");
const { permit, redact, allowedState } = require("../../services/telegramBot/api/execute");
const { project, classify, config, matchRule } = require("../../services/telegramBot/api/events");
const { packet } = require("../../services/telegramBot/api/wire");
const bot = { _id: "fixture", origin: "https://example.invalid", active: true, verified: true };
const store = { ...bot, purpose: "storefront" };
test("Telegram API 10.5 covers the entire pinned catalog and all referenced input types", () => {
  assert.equal(schema.version, "10.5");
  const names = Object.keys(schema.methods);
  assert.equal(names.length, 194);
  assert.deepEqual(schema.groups.flat().sort(), names.sort());
  assert.equal(
    Object.values(schema.methods).reduce((n, o) => n + Object.keys(o).length, 0),
    997
  );
  assert.equal(Object.keys(schema.types).length, 184);
  const primitive = ["Integer", "String", "Boolean", "Float", "True", "InputFile"];
  for (const def of [...Object.values(schema.types), ...Object.values(schema.methods)]) {
    for (const code of Object.values(def)) {
      for (const t of code
        .replace(/^!?(?:\[\])*/, "")
        .split("#")[0]
        .split("|"))
        assert.ok(t.startsWith("=") || primitive.includes(t) || Object.hasOwn(schema.types, t), t);
    }
  }
  for (const [m, def] of Object.entries(schema.methods)) {
    assert.equal(record(def, { unexpected: true }), false, m);
    assert.equal(record(def, {}), !Object.values(def).some(v => v.startsWith("!")), m);
  }
  for (const lang of ["vi", "en"]) {
    const { messages } = require("../../locales/telegram/" + lang + ".json");
    for (const key of names) assert.ok(messages["apiMethod_" + key], key);
    for (const key of schema.updates) assert.ok(messages["apiEvent_" + key], key);
  }
});
test("No arbitrary methods, undocumented parameters, malformed arrays or token overrides", () => {
  for (const m of ["__proto__", "toString", "getMe/../sendMessage", "GETME", null])
    assert.throws(() => prepare(bot, m, {}));
  for (const p of [
    { token: "x" },
    { text: "x" },
    { text: "x", chat_id: 0 },
    { text: "x", chat_id: 1, extra: false },
    { text: "x".repeat(4097), chat_id: 2 },
    { text: "x", chat_id: 2, reply_markup: { inline_keyboard: [[{ text: "a", url: "x", callback_data: "y" }]] } }
  ])
    assert.throws(() => prepare(bot, "sendMessage", p));
  assert.equal(valid("String#1-4b", "😀"), true);
  assert.equal(valid("String#1-3b", "😀"), false);
  assert.equal(valid("Integer", Number.MAX_SAFE_INTEGER + 1), false);
  const p = {
    chat_id: -12,
    text: "test",
    disable_notification: false,
    reply_markup: { inline_keyboard: [[{ text: "OK", callback_data: "a" }]] }
  };
  assert.deepEqual(prepare(bot, "sendMessage", p).params, p);
  const commands = [{ command: "help", description: "Help" }];
  assert.doesNotThrow(() =>
    prepare(bot, "setMyCommands", { commands, language_code: "vi", scope: { type: "default" } })
  );
  assert.throws(() => prepare(bot, "setMyCommands", { commands: [...commands, ...commands] }));
  assert.throws(() => prepare(bot, "sendPoll", { chat_id: 1, question: "?", type: "quiz", options: [{ text: "a" }] }));
});
test("Nested media references map to multipart body without stringifying binary data", () => {
  const params = {
    chat_id: "@test",
    media: [
      { type: "photo", media: "attach://f0" },
      { type: "video", media: "id" }
    ],
    disable_notification: false
  };
  assert.deepEqual(prepare(bot, "sendMediaGroup", params).files, ["f0"]);
  assert.throws(() => prepare(bot, "sendMediaGroup", { ...params, media: params.media.slice(1) }));
  const bytes = Buffer.from([0, 255, 17, 188]);
  const req = packet(params, [{ key: "f0", name: "sample.png", buffers: [bytes] }]);
  assert.match(req.type, /^multipart\/form-data; boundary=/);
  assert.ok(req.body.includes(bytes));
  assert.ok(req.body.includes(JSON.stringify(params.media)));
  assert.ok(req.body.includes("\r\n\r\nfalse\r\n"));
  assert.equal(JSON.parse(packet({ offset: 0 }, []).body).offset, 0);
});
test("Webhook ownership, pinned fields, mandatory store updates and opt-in subscriptions", () => {
  const core = allowed(bot);
  assert.deepEqual(core, ["message", "my_chat_member"]);
  assert.equal(same(allowed(store), [...core, "pre_checkout_query", "callback_query"]), true);
  assert.deepEqual(allowed({ ...bot, apiUpdates: ["unknown", "poll", "message"] }), [...core, "poll"]);
  for (const p of [
    { url: "" },
    { secret_token: "x" },
    { drop_pending_updates: true },
    { ip_address: "127.0.0.1" },
    { certificate: "a" },
    { allowed_updates: core },
    { max_connections: 101 }
  ])
    assert.throws(() => prepare(store, "setWebhook", p));
  const { params } = prepare(store, "setWebhook", { allowed_updates: schema.updates });
  assert.equal(params.url, bot.origin + "/api/integrations/telegram-bot/webhook/fixture");
  assert.equal(params.drop_pending_updates, false);
  assert.throws(() => prepare(bot, "deleteWebhook", { drop_pending_updates: true }));
  assert.throws(() => prepare(store, "setMySettings", { callback_query_mode: "auto" }));
  assert.throws(() => allowedState(bot, "getUpdates", {}));
  assert.throws(() => allowedState(store, "refundStarPayment", {}));
  assert.throws(() => allowedState(store, "sendInvoice", {}));
});
test("Privilege, payment classification and credential redaction", () => {
  assert.equal(permit({ role: "admin" }), true);
  assert.equal(permit({ role: "user" }, "getMe"), false);
  assert.equal(permit({ role: "admin" }, "getMe"), true);
  assert.equal(risk("getManagedBotToken"), "access");
  assert.equal(risk("sendMessage", { allow_paid_broadcast: true }), "money");
  assert.equal(risk("getMyName"), "read");
  const output = redact(
    { items: [{ secret_token: "a", text: "test123", provider_token: "a", passport_data: "data" }] },
    "test123"
  );
  assert.deepEqual(output, { items: [{ text: "•••" }] });
});
test("29 update types, one event per update, projection strips secrets and nested payment data", () => {
  assert.equal(new Set(schema.updates).size, 29);
  for (const k of schema.updates) assert.equal(classify({ [k]: {} }), k);
  assert.equal(classify({ message: {}, poll: {} }), null);
  assert.equal(classify({ other: {} }), null);
  const update = {
    update_id: 1,
    message: {
      text: "/verify xyz",
      message_id: 7,
      chat: { id: 12 },
      invoice: { title: "sensitive" },
      photo: [{ file_id: "abc" }]
    }
  };
  assert.deepEqual(project(update, "message"), {
    event: "message",
    update_id: 1,
    message_id: 7,
    chat_id: 12,
    media: "photo",
    file_id: "abc"
  });
  const rule = { action: "reply", event: "message", target: "a".repeat(24), text: "Welcome", match: "Xin chào" };
  assert.ok(matchRule(rule, { event: "message", text: "XIN CHÀO" }));
  assert.ok(!matchRule(rule, { event: "message", text: "Xin" }));
  const check = r => config({ enabled: true, rules: [{ ...rule, ...r }] });
  assert.doesNotThrow(() => check({}));
  for (const bad of [
    { text: "https://example.invalid" },
    { match: "/start" },
    { match: "" },
    { target: undefined },
    { event: "pre_checkout_query" }
  ])
    assert.throws(() => check(bad));
});

test("The transport keeps all 194 methods on Telegram's host and never retries uncertain calls", async t => {
  const { request } = require("../../services/telegramBot/api/wire");
  const { wrap } = require("../../services/zaloBot/common");
  const transport = require("../../services/egress/transport");
  const input = { token: wrap("99999:dummyTestOnly") };
  let expected,
    calls = 0;
  t.mock.method(transport, "agent", async scope => {
    assert.equal(scope, "telegram");
    return null;
  });
  t.mock.method(transport, "fetchJSON", async (url, options) => {
    calls++;
    assert.equal(url.origin, "https://api.telegram.org");
    assert.equal(url.pathname.split("/").pop(), expected);
    assert.equal(options.method, "POST");
    if (expected === "rate") throw Error("unexpected method");
    return { ok: true, json: async () => ({ ok: true, result: false }) };
  });
  for (expected of Object.keys(schema.methods)) {
    assert.deepEqual(await request(input, expected, {}, async () => true), { result: false });
  }
  assert.deepEqual(await request(input, "getMe", {}, async () => false), { error: "revoked" });
  await assert.rejects(request(input, "malformed", {}, async () => true));
  assert.equal(calls, 194);
  transport.fetchJSON.mock.mockImplementation(async () => ({
    ok: false,
    json: async () => ({
      ok: false,
      error_code: 429,
      description: "bot 99999:dummyTestOnly",
      parameters: { retry_after: 5 }
    })
  }));
  assert.deepEqual(await request(input, "getMe", {}, async () => true), {
    error: "429",
    reason: "bot •••",
    retryAfter: 5
  });
  let attempts = 0;
  transport.fetchJSON.mock.mockImplementation(async () => {
    attempts++;
    throw Error("interrupted");
  });
  assert.deepEqual(await request(input, "sendMessage", {}, async () => true), { error: "unknown" });
  assert.equal(attempts, 1);
});
