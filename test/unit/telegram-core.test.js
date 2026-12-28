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
