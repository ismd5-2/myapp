"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { defaults, validate, resolve, makeKeyboard } = require("../../services/telegramBot/menu");
const { nextStore } = require("../../services/telegramBot/console");
const { transition } = require("../../services/telegramBot/runtime");
const { quiet } = require("../../services/telegramBot/dispatch");
const { match, eligible, available } = require("../../services/telegramBot/stars");
const { hash } = require("../../services/zaloBot/common");
const origin = "https://shop.example";
test("only reachable bilingual screens and approved actions can be published", () => {
  const s = defaults();
  assert.deepEqual(validate(s, origin).data, s);
  const b = s.pages[0].rows[0][0];
  for (const action of ["shell", "__proto__", "deploy", "page", "url"]) {
    b.action = action;
    assert.ok(validate(s, origin).error);
  }
  b.dest = origin + "/support";
  assert.ok(validate(s, origin).data);
  for (const dest of ["https://other.example/support", origin + "/admin", origin + "/profile?x=1"]) {
    b.dest = dest;
    assert.ok(validate(s, origin).error);
  }
  b.action = "home";
  b.dest = "";
  s.pages.push({ ...s.pages[0], key: "other" });
  assert.match(validate(s, origin).error, /unreachable/);
});
test("store page variables are restricted to non-personal labels and counts", () => {
  const { renderText } = require("../../services/telegramBot/menu");
  const store = defaults();
  store.pages[0].text.en = "{language} · {count}";
  assert.ok(validate(store, origin).data);
  assert.equal(renderText(store.pages[0].text.en, "en", 4), "en · 4");
  store.pages[0].text.en = "{token}";
  assert.equal(validate(store, origin).error, "home.text.en");
});
test("bad offer, missing support and missing translation fail before release", () => {
  const s = defaults();
  s.sales = true;
  assert.ok(validate(s, origin).error);
  s.offers = [{ sku: "service", stars: 45 }];
  s.support = "shop_bot";
  s.terms = { vi: "Điều khoản", en: "Terms" };
  assert.ok(validate(s, origin).data);
  s.offers.push(s.offers[0]);
  assert.ok(validate(s, origin).error);
  s.offers.pop();
  s.pages[0].text.vi = "";
  assert.ok(validate(s, origin).error);
});
test("opaque callbacks are bound to one message, connection and release", () => {
  const state = { mid: 7, until: 600, revision: "x", release: 2 };
  const kb = makeKeyboard(defaults().pages[0].rows, state, "vi");
  const data = kb.inline_keyboard[0][0].callback_data;
  assert.ok(Buffer.byteLength(data) <= 64);
  const query = { data, message: { message_id: 7 } };
  assert.equal(resolve(state, query, "x", 2, 599).action, "catalog");
  for (const args of [
    ["x", 1, 2],
    ["x", 2, 600],
    ["y", 2, 10]
  ])
    assert.equal(resolve(state, query, ...args), null);
  query.message.message_id = 8;
  assert.equal(resolve(state, query, "x", 2, 599), null);
  query.message.message_id = 7;
  makeKeyboard([], state, "vi");
  assert.equal(resolve(state, query, "x", 2, 599), null);
});
test("back never repeats a payment or support submission", () => {
  const s = { stack: [] };
  for (const action of ["home", "catalog", "detail", "checkout", "buy"]) transition(s, { action });
  assert.equal(transition(s, { action: "back" }).action, "detail");
  assert.equal(transition(s, { action: "back" }).action, "catalog");
  for (let i = 0; i < 20; i++) transition(s, { action: "page" });
  assert.equal(s.stack.length, 10);
  transition(s, { action: "home" });
  assert.deepEqual(s.stack, []);
});
test("draft and restoration cannot reopen a paused store", () => {
  const old = defaults();
  const newer = defaults();
  newer.wallet = true;
  const s = nextStore({}, { op: "publish", version: 0 }, old);
  assert.equal(s.paused, true);
  const draft = nextStore(s, { op: "draft", version: 1 }, newer);
  assert.equal(draft.live.wallet, false);
  assert.equal(draft.release, 1);
  const next = nextStore(draft, { op: "publish", version: 2 }, newer);
  const restored = nextStore(next, { op: "restore", version: 3 }, next.history[0].menu);
  assert.equal(restored.release, 3);
  assert.equal(restored.live.wallet, false);
  assert.equal(restored.paused, true);
});
test("Stars receipts check bot, sender, currency, payload and exact integer amount", () => {
  const a = { bot: "b", _id: "i", senderKey: hash("b", "5"), price: 21 };
  const pay = { currency: "XTR", invoice_payload: "i", total_amount: 21 };
  const b = { _id: "b" };
  assert.ok(match(a, pay, 5, b));
  for (const patch of [{ currency: "VND" }, { total_amount: 22 }, { invoice_payload: "j" }])
    assert.equal(match(a, { ...pay, ...patch }, 5, b), false);
  assert.equal(match(a, pay, 6, b), false);
  assert.equal(match(a, pay, 5, { _id: "z" }), false);
  const p = { active: true, kind: "service", sku: "A", availableUnits: 1, holds: [{ until: new Date(200) }] };
  const shop = { live: { sales: true, offers: [{ sku: "A", stars: 21 }] } };
  assert.equal(eligible(shop, p), 21);
  assert.equal(eligible({ ...shop, paused: true }, p), 0);
  assert.equal(eligible(shop, { ...p, kind: "addon" }), 0);
  assert.equal(available(p, 199), 0);
  assert.equal(available(p, 200), 1);
});
test("quiet hours use UTC+7 and cross midnight", () => {
  const b = { quietStart: 22, quietEnd: 7 };
  assert.equal(quiet(b, Date.UTC(2026, 1, 1, 16)), true);
  assert.equal(quiet(b, Date.UTC(2026, 1, 1, 0)), false);
});
test("mixed wallet and Stars postings are rejected at schema validation", async () => {
  const Order = require("../../models/CommerceOrder");
  const row = new Order({
    user: "0123456789abcdef01234567",
    reference: "XTR1",
    total: 21,
    status: "fulfilled",
    idempotencyKey: "a",
    fingerprint: "b",
    currency: "XTR",
    paymentSource: "telegram_stars",
    starPaymentRef: "test"
  });
  await row.validate();
  row.payment = row.user;
  await assert.rejects(row.validate(), /paymentSource/);
  row.payment = undefined;
  row.currency = "VND";
  await assert.rejects(row.validate(), /paymentSource/);
  row.paymentSource = "wallet";
  row.starPaymentRef = undefined;
  await assert.rejects(row.validate(), /payment/);
});
