"use strict";
// Run only against a disposable, loopback replica set. No Telegram network calls.
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { id, hash, wrap } = require("../services/zaloBot/common");
const { Bot, Target } = require("../models/TelegramBot");
const User = require("../models/User");
const Product = require("../models/CommerceProduct");
const Order = require("../models/CommerceOrder");
const Grant = require("../models/CommerceEntitlement");
const { Payment, Intent, Session } = require("../models/TelegramStore");
const { defaults } = require("../services/telegramBot/menu");
const api = require("../services/zaloBot/provider").telegram;
const hooks = require("../services/zaloBot/links").telegram;
const stars = require("../services/telegramBot/stars");
const consoleApi = require("../services/telegramBot/console");
const origin = "https://store.example";
async function main() {
  const port = Number(process.argv[2]);
  assert.ok(port > 1024 && port < 65536 && process.env.NODE_ENV === "test");
  process.env.APP_URL = origin;
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/tg_test_" + Date.now() + "?directConnection=true", {
    serverSelectionTimeoutMS: 3000
  });
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  const owner = new mongoose.Types.ObjectId(),
    buyer = new mongoose.Types.ObjectId();
  await User.collection.insertMany([
    { _id: owner, email: "staff@example.invalid", role: "admin", active: true },
    { _id: buyer, email: "buyer@example.invalid", role: "user", active: true }
  ]);
  const b = id(),
    secret = id(),
    who = 123,
    chat = 777;
  const store = defaults();
  store.offers = [{ sku: "TEST", stars: 5 }];
  store.sales = true;
  store.support = "test_bot";
  store.terms = { vi: "Điều khoản", en: "Terms" };
  store.stock = true;
  store.tracking = true;
  store.tickets = true;
  const p = await Product.create({
    name: "Course",
    sku: "TEST",
    price: 1000,
    active: true,
    kind: "service",
    delivery: "content",
    availableUnits: 1
  });
  await Bot.create({
    _id: b,
    purpose: "storefront",
    owner,
    token: wrap("test"),
    hook: wrap(secret),
    origin,
    account: hash(who),
    username: "qit_test_bot",
    active: true,
    verified: true,
    privateLink: true,
    language: "en",
    revision: id(),
    store: { version: 1, release: 1, paused: false, live: store }
  });
  const bot = await Bot.findById(b).select("+token +store").lean();
  const tg = await Target.create({
    _id: id(),
    bot: b,
    owner: buyer,
    kind: "PRIVATE",
    chat: wrap(String(chat)),
    senderKey: hash(b, String(chat)),
    chatKey: hash(b, String(chat)),
    revision: id(),
    state: "active"
  });
  const calls = [];
  api.storeCall = async (token, method, fields, guard) => {
    if (guard && !(await guard())) return { error: "revoked" };
    calls.push({ method, fields });
    return { result: method === "sendMessage" ? { message_id: 50 } : true };
  };
  api.call = async () => {
    throw Error("unexpected provider call");
  };
  let i = 0;
  const from = { id: chat, is_bot: false },
    dest = { id: chat, type: "private" };
  const message = { chat: dest, from, message_id: 5, date: Math.floor(Date.now() / 1000) };
  async function deliver(data, update = ++i, header = secret) {
    let code;
    await hooks.receive(
      { params: { botRef: b }, is: () => true, get: () => header, body: { update_id: update, ...data } },
      {
        locals: {},
        sendStatus: c => {
          code = c;
        },
        set() {
          return this;
        }
      }
    );
    return code;
  }
  const start = { message: { ...message, text: "/start" } };
  assert.equal(await deliver(start, 0, "bad"), 403);
  assert.equal(await deliver(start), 200);
  assert.equal(calls.length, 2, JSON.stringify(calls));
  assert.equal(await Session.countDocuments(), 1);
  const menu = calls.at(-1).fields.reply_markup.inline_keyboard;
  const callback = {
    callback_query: {
      id: "test",
      from,
      message: { chat: dest, message_id: 50, from: { id: who, is_bot: true } },
      data: menu[0][0].callback_data
    }
  };
  assert.equal(await deliver(callback), 200);
  assert.equal(calls.at(-1).method, "editMessageText", JSON.stringify(calls.slice(-2)));
  assert.match(calls.at(-1).fields.text, /Catalog/);
  const size = calls.length;
  for (let j = 0; j < 100; j++) assert.equal(await deliver(callback, i), 200);
  assert.equal(calls.length, size);
  await deliver({ callback_query: { ...callback.callback_query, from: { id: 234, is_bot: false } } });
  assert.equal(calls.length, size + 1);
  assert.equal(calls.at(-1).method, "answerCallbackQuery");
  await deliver({ message: { ...message, text: "/shop missing" } });
  assert.match(calls.at(-1).fields.text, /Catalog · 0/);
  await deliver({ message: { ...message, text: "/shop couRse" } });
  assert.match(calls.at(-1).fields.text, /Catalog · 1/);
  await deliver({ message: { ...message, text: "/faq" } });
  assert.equal(calls.at(-1).fields.text, store.faq.en);
  const intent = id();
  await stars.invoice(bot, chat, tg, p, 5, intent);
  const payment = { invoice_payload: intent, total_amount: 5, currency: "XTR" };
  await deliver({ pre_checkout_query: { ...payment, id: "checkout", from } });
  assert.equal(calls.at(-1).fields.ok, true, JSON.stringify(calls.at(-1)));
  assert.equal(await Grant.countDocuments(), 0);
  assert.equal((await Intent.findById(intent)).state, "reserved");
  const charge = { ...payment, telegram_payment_charge_id: "receipt" };
  for (let j = 0; j < 2; j++) await deliver({ message: { ...message, successful_payment: charge } });
  assert.equal(await Order.countDocuments({ currency: "XTR" }), 1);
  assert.equal(await Grant.countDocuments({ status: "active" }), 1);
  assert.equal((await Product.findById(p._id)).availableUnits, 0);
  await deliver({ message: { ...message, refunded_payment: charge } });
  await deliver({ message: { ...message, refunded_payment: charge } });
  assert.equal(await Payment.countDocuments({ state: "refunded" }), 1);
  assert.equal(await Grant.countDocuments({ status: "active" }), 0);
  assert.equal(await Order.countDocuments({ status: "refunded" }), 1);
  const early = { ...charge, telegram_payment_charge_id: "early" };
  await deliver({ message: { ...message, refunded_payment: early } });
  await deliver({ message: { ...message, successful_payment: early } });
  assert.equal(await Order.countDocuments(), 1);
  await assert.rejects(
    consoleApi.read({ params: { bot: b }, user: { _id: buyer, email: "buyer@example.invalid", role: "admin" } })
  );
  const view = await consoleApi.read({
    params: { bot: b },
    user: { _id: owner, email: "staff@example.invalid", role: "admin" }
  });
  assert.equal(view.release, 1);
  assert.equal(view.outstanding, 0);
  assert.equal(view.funnel[0].fulfilled, 1);
  assert.equal(view.funnel[0].invoice, 1);
  assert.equal(view.funnel[0].catalog, 3);
  const dispatch = require("../services/telegramBot/dispatch");
  await dispatch.queue(bot, tg._id, "stock", "first", "First");
  await dispatch.send(bot);
  assert.equal(calls.at(-1).fields.text, "First");
  const beforeStop = Date.now();
  await dispatch.queue(bot, tg._id, "support", "second", "Second");
  await deliver({ message: { ...message, text: "/stop" } });
  const stopped = calls.length;
  await dispatch.send(bot);
  await dispatch.queue(bot, tg._id, "stock", "late", "Late", null, beforeStop);
  await dispatch.send(bot);
  assert.equal(calls.length, stopped);
  assert.equal(await require("../models/TelegramStore").Message.countDocuments({ state: "revoked" }), 2);
  assert.ok(!JSON.stringify(view).includes(secret));
  const admin = { user: { _id: owner, role: "admin" }, id: id() };
  const draft = { ...admin, body: { op: "draft", bot: b, version: 1, menu: store } };
  await consoleApi.write(draft);
  await assert.rejects(consoleApi.write(draft));
  await consoleApi.write({
    ...admin,
    body: { op: "publish", bot: b, menu: store, version: 2, reason: "Integration check" }
  });
  await consoleApi.write({ ...admin, body: { op: "restore", bot: b, version: 3, ref: "1", reason: "Restore test" } });
  assert.equal((await consoleApi.read({ ...admin, params: { bot: b } })).release, 3);
  const endpoint = new mongoose.Types.ObjectId();
  const source = String(endpoint);
  await Product.updateOne({ _id: p._id }, { $set: { stockBot: b, stockSource: source } });
  await Bot.updateOne({ _id: b }, { $set: { "store.live.source": source } });
  const inventory = require("../services/telegramBot/inventory");
  const inbound = { _id: endpoint, inboundOwner: owner };
  const feed = {
    id: "stock-1",
    data: {
      bot: b,
      type: "telegram.stock.v1",
      sku: p.sku,
      units: 4,
      revision: (await Product.findById(p._id)).stockRevision,
      asOf: Date.now()
    }
  };
  assert.equal((await inventory.receive(inbound, feed)).accepted, true);
  assert.equal((await inventory.receive(inbound, feed)).replayed, true);
  await assert.rejects(inventory.receive(inbound, { ...feed, id: "stale" }));
  await assert.rejects(inventory.receive({ ...inbound, inboundOwner: buyer }, feed));
  await Target.deleteOne({ _id: tg._id });
  await deliver({ message: { ...message, text: "/orders" } });
  assert.match(calls.at(-1).fields.text, /link/);
  console.log(
    "PASS storefront webhook, 100 replays, account scope, invoice, fulfillment, refund ordering, CAS, publish, restore, inventory and unlink"
  );
}
main()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name?.startsWith("tg_test_"))
      await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
