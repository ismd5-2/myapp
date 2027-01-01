"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const zalo = require("../../services/channelApi/zalo");
const facebook = require("../../services/channelApi/facebook");
const { id, hash, wrap } = require("../../services/zaloBot/common");
const provider = require("../../services/zaloBot/provider");
const transport = require("../../services/egress/transport");

test("API method plans reject unknown methods, raw endpoints, credentials and unscoped recipients", async () => {
  for (const [adapter, methods] of [
    [zalo, ["getWebhookInfo", "setWebhook", "getMe", "sendMessage", "sendSticker"]],
    [facebook, ["getPage", "getSubscribedApps", "connection", "replyText", "replyPhoto"]]
  ]) {
    const account = { methods, cfg: { channel: "page", account: "1111" }, bot: { name: "example" } };
    for (const unknown of ["__proto__", "toString", "getMe/../setWebhook", "sendInvoice", "getUpdates"]) {
      await assert.rejects(adapter.plan(account, unknown, {}), { statusCode: 400 });
    }
    for (const method of methods) {
      for (const params of [
        { url: "https://example.invalid" },
        { token: id() },
        { chat_id: "12", text: "Hello" },
        { text: "Hello", recipient: "12" }
      ]) {
        await assert.rejects(adapter.plan(account, method, params), { statusCode: 400 });
      }
    }
  }
});
test("Zalo summaries do not return callback addresses or provider tokens", async t => {
  const secret = id();
  const context = {
    methods: ["getMe", "getWebhookInfo"],
    bot: { name: "test", token: wrap(secret), account: hash("123"), origin: "https://example.invalid", _id: id() }
  };
  t.mock.method(provider, "call", async (_token, name) => ({
    result:
      name === "getMe"
        ? { id: "123", account_name: "Example", token: secret, can_join_groups: true }
        : { url: "https://example.invalid/" + secret }
  }));
  const profile = await (await zalo.plan(context, "getMe", {})).run();
  assert.deepEqual(profile, { accountName: "Example", accountType: null, canJoinGroups: true });
  const result = await (await zalo.plan(context, "getWebhookInfo", {})).run();
  assert.deepEqual(result, { configured: true, matches: false });
});
test("Page checks use fixed Graph API paths, reject revoked access and never expose paging tokens", async t => {
  const methods = ["getPage", "getSubscribedApps"];
  const cfg = { channel: "page", account: "2222", appId: "7777", token: id() + id() };
  const requests = [];
  t.mock.method(transport, "agent", async scope => {
    assert.equal(scope, "facebook");
    return null;
  });
  t.mock.method(transport, "fetchJSON", async (url, options) => {
    requests.push(url.pathname);
    assert.equal(url.hostname, "graph.facebook.com");
    assert.ok(!url.href.includes(cfg.token));
    assert.equal(options.headers.Authorization, "Bearer " + cfg.token);
    return {
      ok: true,
      json: async () => ({
        id: cfg.account,
        data: url.searchParams.has("after")
          ? [{ id: cfg.appId, subscribed_fields: ["message_echoes"] }]
          : [{ id: "3333", subscribed_fields: ["messages"], access_token: cfg.token }],
        paging: url.searchParams.has("after")
          ? {}
          : { next: "https://example.invalid/" + cfg.token, cursors: { after: "cursor" } }
      })
    };
  });
  const subscribe = await facebook.plan({ methods, cfg }, "getSubscribedApps", {});
  await assert.rejects(
    subscribe.run(() => false),
    { statusCode: 409 }
  );
  assert.equal(requests.length, 0);
  assert.deepEqual(await subscribe.run(() => true), {
    applications: 2,
    appMatched: true,
    messages: false,
    echoes: true,
    more: false,
    verified: false
  });
  assert.deepEqual(requests, ["/v27.0/me", "/v27.0/2222/subscribed_apps", "/v27.0/2222/subscribed_apps"]);
  cfg.appId = "3333";
  assert.equal((await subscribe.run(() => true)).verified, true);
  delete cfg.appId;
  await assert.rejects(
    subscribe.run(() => true),
    { i18nKey: "zalo.apiPageAppRequired" }
  );
  t.mock.method(transport, "fetchJSON", async () => ({ ok: true, json: async () => ({ id: "other" }) }));
  const profile = await facebook.plan({ methods, cfg }, "getPage", {});
  await assert.rejects(
    profile.run(() => true),
    { statusCode: 502 }
  );
});
