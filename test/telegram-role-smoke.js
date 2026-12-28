"use strict";
// Run in a disposable, loopback-only MongoDB replica set with test/helpers/env.js.
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const port = Number(process.argv[2]);
assert.equal(process.env.NODE_ENV, "test");
assert(Number.isInteger(port) && port >= 30000 && port <= 65535);
process.env.APP_URL = "https://store.example";
delete process.env.TELEGRAM_BOT_TOKEN;
delete process.env.TELEGRAM_WEBHOOK_SECRET;
const token = "123456789:only_for_local_fixture_123456";
const secret = "local_fixture_webhook_key";
async function main() {
  await mongoose.connect("mongodb://127.0.0.1:" + port + "/tg_test_" + Date.now() + "?directConnection=true", {
    serverSelectionTimeoutMS: 5000
  });
  const api = require("../services/zaloBot/provider").telegram;
  const { account, authorizedAddon, reserve } = require("../services/telegramBot/ownership");
  const { inventory, preview, apply, recover } = require("../services/telegramBot/roleTransfer");
  const { Transfer } = require("../services/telegramBot/roleState");
  const { Bot } = require("../models/TelegramBot");
  const config = require("../services/config");
  const key = account(token);
  const actor = new mongoose.Types.ObjectId();
  const req = { user: { _id: actor, role: "admin" }, authSessionId: "only-this-session" };
  const addon = mongoose.connection.collection("addon_telegram-bot_settings");
  await require("../models/Addon").collection.insertOne({
    _id: "telegram-bot",
    enabled: true,
    manifest: { version: "1.9.0" },
    trust: { source: "official" },
    digest: "fixture",
    health: { status: "healthy" }
  });
  await addon.insertOne({ _id: "bot", token, secret: "fixture_addon", preserve: true });
  await config.setMany([
    { key: "telegram_bot_token", value: token },
    { key: "telegram_webhook_secret", value: secret }
  ]);
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  const url = process.env.APP_URL + "/api/integrations/telegram/webhook/" + secret;
  let info = { url, pending_update_count: 0, allowed_updates: ["message"] };
  let lost = 0,
    writes = 0;
  api.call = async (given, method, args) => {
    assert.equal(given, token);
    if (method === "getMe") return { result: { is_bot: true, id: 123456789, username: "fixture_bot" } };
    if (method === "getWebhookInfo") return lost > 0 ? (lost--, { error: "network" }) : { result: { ...info } };
    assert(["setWebhook", "deleteWebhook"].includes(method));
    assert.equal(args.drop_pending_updates, false);
    writes++;
    info = { url: args.url || "", allowed_updates: args.allowed_updates || [], pending_update_count: 0 };
    return { result: true };
  };
  const rejects = (promise, name) => assert.rejects(promise, e => e.i18nKey === "telegram." + name);
  const before = await inventory(actor);
  assert.equal(before.rows.length, 1);
  assert(before.rows[0].conflict);
  assert.equal(await authorizedAddon(token), false);
  assert.deepEqual(before.rows[0].configured, ["login", "addon"]);
  assert.equal((await preview(req, { key })).route, "login");
  await rejects(reserve("core", token), "conflict");
  info.url = "https://other.example/keep";
  await rejects(preview(req, { key, to: "core" }), "roleForeign");
  info.url = url;
  info.pending_update_count = 1;
  await rejects(preview(req, { key, to: "addon" }), "roleBusy");
  info.pending_update_count = 0;
  const keep = await preview(req, { key, to: "login" });
  assert(!JSON.stringify([before, keep]).includes(secret));
  assert(!JSON.stringify([before, keep]).includes(token));
  const encrypted = await Transfer.findById(keep.ticket).select("+payload").lean();
  assert(!encrypted.payload.includes(token));
  await rejects(apply({ ...req, authSessionId: "other" }, keep.ticket), "stale");
  const stale = await preview(req, { key, to: "addon" });
  await apply(req, keep.ticket);
  assert.equal((await inventory(actor)).rows[0].conflict, false);
  await rejects(apply(req, keep.ticket), "stale");
  await rejects(apply(req, stale.ticket), "stale");
  assert.equal(writes, 0);
  assert((await addon.findOne({ _id: "bot" })).preserve);
  const run = async (to, backup) => apply(req, (await preview(req, { key, to, backup })).ticket);
  await run("restore", keep.ticket);
  assert((await inventory(actor)).rows[0].conflict);
  const plan = await preview(req, { key, to: "addon" });
  const original = api.call;
  api.call = async (...args) => {
    const result = await original(...args);
    if (args[1] === "setWebhook" && args[2].url !== url) lost = 1;
    return result;
  };
  await rejects(apply(req, plan.ticket), "apiResponse");
  assert.equal(info.url, url);
  assert.equal(config.get("telegram_bot_token"), token);
  api.call = original;
  const outage = await preview(req, { key, to: "addon" });
  lost = 2;
  await rejects(apply(req, outage.ticket), "roleReview");
  await rejects(reserve("login", token), "conflict");
  await recover(req, outage.ticket);
  assert.equal(info.url, url);
  const a = await preview(req, { key, to: "addon" }),
    b = await preview(req, { key, to: "core" });
  const race = await Promise.allSettled([apply(req, a.ticket), apply(req, b.ticket)]);
  assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
  const state = (await inventory(actor)).rows[0];
  assert.equal(state.configured.length, 1);
  if (state.assigned === "core") await Bot.updateOne({ account: key }, { $unset: { challengeUntil: 1, challenge: 1 } });
  if (state.assigned === "core") await run("addon");
  assert.equal(await authorizedAddon(token), true);
  assert.equal(config.get("telegram_bot_token"), "");
  assert.equal(info.url, process.env.APP_URL + "/share/telegram-bot/webhook");
  const done = await run("core");
  assert.match(done.command, /^\/verify [\w-]{24}$/);
  assert.equal(await authorizedAddon(token), false);
  assert.match(info.url, /\/telegram-bot\/webhook\/[\w-]{24}$/);
  await rejects(preview({ ...req, user: { _id: new mongoose.Types.ObjectId() } }, { key }), "unavailable");
  await rejects(preview(req, { key, to: "login" }), "roleBusy");
  assert.equal(await Transfer.countDocuments({ pending: true }), 0);
  console.log(
    "PASS collision, isolation, preview, encrypted restore, race, compensation, recovery, addon and Core verification"
  );
}
main()
  .then(() => mongoose.disconnect())
  .then(() => process.exit(0))
  .catch(e => {
    console.error(e);
    process.exit(1);
  });
