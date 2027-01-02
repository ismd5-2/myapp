"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { hash, wrap } = require("../../services/zaloBot/common");
const provider = require("../../services/zaloBot/provider").telegram;
const { normalize } = require("../../services/telegramBot/hooks");
const transport = require("../../services/egress/transport");
const bot = { username: "example_bot", account: hash(1789) };
test("Telegram accepts only the intended bot, sender and topic, keeping local commands out of group dialogue", () => {
  const input = {
    from: { id: 45, is_bot: false },
    date: Math.floor(Date.now() / 1000),
    message_id: 1,
    chat: { id: -123, type: "supergroup" },
    is_topic_message: true,
    message_thread_id: 21,
    text: "@Example_Bot Hello"
  };
  assert.equal(normalize(bot, input).m.chat.id, "-123:21");
  assert.equal(normalize(bot, input).value, "Hello");
  assert.equal(normalize(bot, { ...input, text: "/bind@example_bot example" }).value, "/bind example");
  for (const change of [
    { text: "/bind@someone_else example" },
    { text: "Hello" },
    { text: "@example_botx Hello" },
    { from: { id: 45, is_bot: true } },
    { message_thread_id: 0 },
    { sender_chat: {} },
    { external_reply: {} },
    { forward_origin: {} },
    { via_bot: {} },
    { date: 1 },
    { chat: { id: -123, type: "channel" } },
    { chat: { id: 442, type: "private" }, is_topic_message: false }
  ])
    assert.equal(normalize(bot, { ...input, ...change }), undefined);
  const reply = { ...input, text: "My reply", reply_to_message: { from: { id: 1789, is_bot: true } } };
  assert.equal(normalize(bot, reply).value, "My reply");
  assert.equal(normalize(bot, { ...reply, reply_to_message: { from: { id: 2, is_bot: true } } }), undefined);
});
test("Telegram uses numeric receipts, restricted API methods, native reply parameters and no URL uploads", async t => {
  let sends = 0;
  t.mock.method(transport, "agent", async scope => {
    assert.equal(scope, "telegram");
    return null;
  });
  t.mock.method(transport, "fetchJSON", async (url, { body }) => {
    sends++;
    assert.equal(url.hostname, "api.telegram.org");
    assert.equal(JSON.parse(body).reply_parameters.allow_sending_without_reply, false);
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 522 } }) };
  });
  const token = "1789:example_token";
  const send = guard =>
    provider.send({ token: wrap(token) }, { chat: wrap("-123:21") }, { text: "Test", replyId: 15 }, guard);
  assert.deepEqual(await send(async () => false), { error: "revoked" });
  assert.deepEqual(await send(async () => true), { receipt: "522" });
  await assert.rejects(provider.call(token, "deleteMessage"));
  assert.equal(sends, 1);
  const media = { format: "pdf", base64: Buffer.from("%PDF-1.7\n").toString("base64") };
  const file = provider.packet("-123:21", { media, replyId: 44 });
  assert.equal(file.method, "sendDocument");
  assert.match(file.body.toString(), /name="message_thread_id"\r\n\r\n21/);
  assert.match(file.body.toString(), /name="document"/);
  assert.match(file.body.toString(), /"message_id":44/);
  assert.throws(() => provider.packet("-123:21", { media, text: "x".repeat(1025) }));
  assert.throws(() => provider.packet("-123", { media: { format: "pdf", base64: "https://example.invalid" } }));
});
test("Telegram message permissions and the emergency stop are independent from Zalo", () => {
  const catalog = require("../../services/mcp/catalog");
  const user = { role: "user", permissions: { admin: ["mcp.write", "zalo.write", "zalo.groups.send"] } };
  assert.equal(catalog.permitted(user, "zalo_group_send"), true);
  const telegram = { role: "user", permissions: { admin: ["mcp.write", "telegram.write", "telegram.groups.send"] } };
  assert.equal(catalog.permitted(telegram, "telegram_group_send"), true);
  assert.equal(catalog.permitted(telegram, "zalo_group_send"), false);
  assert.equal(catalog.permitted(user, "telegram_group_send"), false);
  assert.equal(
    catalog.bundleTools.some(tool => tool.startsWith("telegram_")),
    false
  );
  assert.equal(new Set(Object.values(catalog.scopes)).size, Object.keys(catalog.scopes).length);
  const models = require("../../models/TelegramBot");
  const other = { ...require("../../models/Zalo"), ...require("../../models/ZaloInbox") };
  for (const [key, model] of Object.entries(models)) {
    assert.notEqual(model.collection.name, other[key].collection.name);
    assert.ok(model.collection.name.startsWith("telegram"));
  }
});

test("Telegram role changes reject ambiguous tokens, active login and occupied slots", () => {
  const { nextState, roles, masked, seal, open } = require("../../services/telegramBot/roleState");
  const { account } = require("../../services/telegramBot/ownership");
  const token = "123456789:fixture_only";
  const key = account(token);
  const s = {
    login: { token, secret: "login_key", enabled: false },
    addon: { token, secret: "addon_key", exists: true },
    usable: true
  };
  assert.deepEqual(roles(s, key), ["login", "addon"]);
  assert.equal(masked(token), "•••6789");
  assert.equal(account("123456789:replacement"), key);
  const keep = nextState(s, key, null, "login");
  assert.deepEqual(roles(keep, key), ["login"]);
  assert.equal(keep.login.secret, "login_key");
  assert.equal(s.addon.token, token);
  assert.throws(() => nextState({ ...s, login: { ...s.login, enabled: true } }, key, null, "addon"), {
    i18nKey: "telegram.roleBusy"
  });
  assert.throws(() => nextState({ ...s, addon: { token: "123456789:replacement" } }, key, null, "addon"), {
    i18nKey: "telegram.roleRotation"
  });
  assert.throws(() => nextState({ ...s, login: { token: "23456:fixture" } }, key, null, "login"), {
    i18nKey: "telegram.roleOccupied"
  });
  const packet = seal(s);
  assert(!packet.includes(token));
  assert.deepEqual(open(packet), s);
});

test("Telegram checks the current webhook, never drops pending updates and refuses external recovery targets", async t => {
  const { move, undo, locate } = require("../../services/telegramBot/roleWebhook");
  const login = { role: "login", url: "https://site.example/login", secret: "key", updates: ["message"] };
  const addon = {
    role: "addon",
    url: "https://site.example/addon",
    secret: "key2",
    updates: ["message", "callback_query"]
  };
  let info = { url: login.url, allowed_updates: login.updates, pending_update_count: 2 };
  let writes = 0;
  t.mock.method(provider, "call", async (_, method, fields) => {
    if (method === "getWebhookInfo") return { result: info };
    assert.equal(method, "setWebhook");
    assert.equal(fields.drop_pending_updates, false);
    info = { ...info, url: fields.url, allowed_updates: [...fields.allowed_updates].reverse() };
    writes++;
    return { result: true };
  });
  await assert.rejects(move("test", login, addon), { i18nKey: "telegram.roleBusy" });
  info.pending_update_count = 0;
  info.has_custom_certificate = true;
  await assert.rejects(move("test", login, addon), { i18nKey: "telegram.roleBusy" });
  info.has_custom_certificate = false;
  assert.equal(writes, 0);
  await move("test", login, addon);
  await undo("test", login, addon);
  assert.equal(info.url, login.url);
  info.url = "https://outside.example/keep";
  assert.deepEqual(locate({ login: {}, addon: {} }, hash(87), info), { role: "foreign" });
  await assert.rejects(undo("test", login, addon), { i18nKey: "telegram.roleForeign" });
  assert.equal(writes, 2);
});

test("Telegram role changes require full admin, an active session and recent device proof", async () => {
  const app = require("express")();
  app.use((req, res, next) => {
    req.user = { role: req.get("x-fixture-role") };
    req.authSessionId = req.get("x-fixture-session");
    next();
  });
  app.use(require("../../services/telegramBot/roleRouter").router());
  app.use((err, req, res, _next) => res.status(403).send(err.i18nKey));
  const server = app.listen(0, "127.0.0.1");
  try {
    await require("node:events").once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port;
    const attempt = (role, session, action) =>
      fetch(url + action, {
        headers: { "x-fixture-role": role, "x-fixture-session": session },
        method: action ? "POST" : "GET"
      });
    for (const response of [await attempt("staff", "session", ""), await attempt("admin", "", "")]) {
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.equal(await response.text(), "telegram.unavailable");
    }
    for (const path of ["/apply", "/preview", "/recover"])
      assert.equal(await (await attempt("admin", "session", path)).text(), "auth.reauthentication_required");
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
