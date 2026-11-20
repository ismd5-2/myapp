"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const express = require("express");
const i18n = require("../../services/i18n");
const scoped = require("../../services/frontendI18n");
const view = require("../../services/view");
const response = require("../../middleware/response");
const middlewareI18n = require("../../middleware/i18n");

const decode = html => JSON.parse(html.match(/data-core-i18n>([\s\S]*?)<\/script>/)[1]);
const admin = { _id: "a".repeat(24), role: "admin" };
const req = (user, lang = "vi") => ({
  lang,
  user,
  originalUrl: user ? "/admin" : "/auth/login",
  cookies: {},
  get: () => "",
  t: key => i18n.translate(lang, key),
  csrfToken: () => "test"
});
test("login/register/reset/verify/setup/error HTML use only page scripts, never internal logs or Admin catalog", async () => {
  for (const lang of ["vi", "en"]) {
    for (const page of [
      "login",
      "register",
      "forgot-password",
      "reset-password",
      "verify-email",
      "setup",
      "404",
      "500"
    ]) {
      const request = req(null, lang);
      const data = view.commonData(request, {
        token: "",
        mode: page === "reset-password" ? "reset" : "forgot",
        verificationSent: false,
        appName: "Test",
        appUrl: "http://localhost"
      });
      assert.equal(Object.keys(data.i18n.messages).length, 0);
      const raw = await view.renderPageFull(page, data);
      const html = scoped.finalize(raw, request);
      if (!html.includes("data-core-i18n")) continue;
      const bundle = decode(html);
      assert.ok(Object.keys(bundle.messages).length < 200, page);
      for (const key of Object.keys(bundle.messages))
        assert.ok(
          !/^(log_format|database_explorer|database_governance|core_help|admin_ai|frontend\.admin_updates)\./.test(key),
          page + ": " + key
        );
      if (page === "login")
        assert.equal(
          bundle.messages["frontend.scripts.your_login_session_has_ended_please_sign_in_again"],
          i18n.translate(lang, "frontend.scripts.your_login_session_has_ended_please_sign_in_again")
        );
    }
  }
});
test("Addon pages include their catalog namespace without exposing unrelated modules", () => {
  for (const lang of ["vi", "en"]) {
    const request = req({ _id: "addon-user", role: "user" }, lang);
    request.originalUrl = "/addons/osint?tab=username";
    const bundle = decode(
      scoped.finalize('<main><script type="application/json" data-core-i18n></script></main>', request)
    );
    assert.equal(bundle.messages["osint.unavailable"], i18n.translate(lang, "osint.unavailable"));
    assert.equal(bundle.messages["osint.usernameHelp"], i18n.translate(lang, "osint.usernameHelp"));
    assert.ok(Object.keys(bundle.messages).every(key => key.startsWith("osint.")));
    assert.ok(!bundle.messages["database_governance.title"]);
  }
});
test("signed page scopes reject missing/tampered/cross-account/expired grants and revoked Admin role", () => {
  const html =
    '<script type="application/json" data-core-i18n></script><script src="/api/admin/assets/js/admin.js"></script>';
  const bundle = decode(scoped.finalize(html, req(admin)));
  assert.ok(bundle.messages["database_explorer.title"]);
  const refresh = (scope, user) => scoped.refresh({ ...req(user), query: { scope } });
  assert.deepEqual(refresh(bundle.scope, admin).messages, bundle.messages);
  for (const [scope, user] of [
    [undefined, admin],
    [bundle.scope + "x", admin],
    [bundle.scope, null],
    [bundle.scope, { ...admin, role: "user" }],
    [bundle.scope, { ...admin, _id: "b".repeat(24) }]
  ])
    assert.throws(() => refresh(scope, user), { statusCode: 403 });
  const prior = Date.now;
  try {
    Date.now = () => prior() + 25 * 60 * 60 * 1000;
    assert.throws(() => refresh(bundle.scope, admin), { statusCode: 403 });
  } finally {
    Date.now = prior;
  }
});
test("AJAX fragments include current page and retained shell translations without unrelated modules", () => {
  const request = req({ _id: "user", role: "user" });
  request.originalUrl = "/wallet";
  const bundle = decode(
    scoped.finalize('<div>Wallet</div><script src="/js/wallet.js"></script>', request, { partial: true })
  );
  assert.ok(bundle.messages["wallet.my_wallet"]);
  assert.ok(bundle.messages["frontend.scripts.try_again"]);
  assert.ok(
    !Object.keys(bundle.messages).some(key => /^(log_format|database_governance|android_automation)\./.test(key))
  );
  const source = fs.readFileSync("public/js/i18n.js", "utf8");
  const data = new Map([["app:i18n:v1:vi", '{"messages":{"internal":"stale"}}']]);
  const storage = {
    get length() {
      return data.size;
    },
    key: i => [...data.keys()][i],
    removeItem: key => data.delete(key),
    setItem: (key, value) => data.set(key, value)
  };
  const root = value => ({ querySelector: () => ({ textContent: JSON.stringify(value) }) });
  let finish;
  const window = { localStorage: storage };
  const document = { ...root(bundle), documentElement: { lang: "vi" } };
  vm.runInNewContext(source, {
    window,
    document,
    fetch: () =>
      new Promise(resolve => {
        finish = resolve;
      })
  });
  assert.equal(data.has("app:i18n:v1:vi"), false);
  assert.equal(window.App.t("internal"), "internal");
  const pending = window.App.refreshTranslations();
  window.App.i18n.readEmbedded(root({ lang: "en", scope: "next", messages: { heading: "Next page" } }));
  finish({ ok: true, json: async () => ({ data: { ...bundle, messages: { heading: "Stale page" } } }) });
  return pending.then(() => assert.equal(window.App.t("heading"), "Next page"));
});
test("HTTP transport scopes HTML and the public translation endpoint cannot enumerate the catalog", async () => {
  const app = express();
  app.use(middlewareI18n, response);
  app.get("/auth/login", async (request, res) => {
    request.csrfToken = () => "test";
    res.send(await view.renderPageFull("login", view.commonData(request)));
  });
  app.get("/wallet", (request, res) => {
    res.set("X-App-Page-Mode", "fragment").send('<div>Wallet</div><script src="/js/wallet.js"></script>');
  });
  app.use("/api/system", require("../../routers/system"));
  app.use((error, request, res, next) => res.apiError(error.statusCode || 500, error.i18nKey));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  try {
    const html = await (await fetch(origin + "/auth/login")).text();
    const bundle = decode(html);
    assert.ok(Object.keys(bundle.messages).length < 100);
    assert.doesNotMatch(html, /log_format\.cache_initialized|database_governance\./);
    const push = await fetch(origin + "/api/system/translations?scope=push&keys=log_format.cache_initialized");
    assert.equal(push.status, 200);
    assert.deepEqual(Object.keys((await push.json()).data.messages).sort(), [
      "frontend.notifications.new_notification",
      "frontend.notifications.open_app_to_read"
    ]);
    const worker = fs.readFileSync("public/sw.js", "utf8");
    assert.match(worker, /translations\?scope=push/);
    const blocked = await fetch(origin + "/api/system/translations");
    assert.equal(blocked.status, 403);
    const refreshed = await fetch(origin + "/api/system/translations?scope=" + encodeURIComponent(bundle.scope));
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.headers.get("cache-control"), "no-store");
    assert.deepEqual((await refreshed.json()).data.messages, bundle.messages);
    const wallet = decode(await (await fetch(origin + "/wallet")).text());
    assert.ok(wallet.messages["wallet.my_wallet"]);
    assert.ok(!wallet.messages["log_format.cache_initialized"]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("lazy API management translations survive adjacent empty string literals", () => {
  const keys = scoped.select(["/api/admin/assets/js/api-management.js"]);
  for (const key of ["frontend.api_management.all_keys", "frontend.api_management.key_status", "frontend.admin.active"])
    assert.ok(keys.includes(key), key);
});
test("VPS lifecycle lazy renderer includes its complete scoped operation/form/help translations", () => {
  const keys = scoped.select(["/api/admin/assets/js/core-platform.js"]);
  for (const key of [
    "vps.title",
    "vps.bootstrap_help",
    "vps.confirm_enroll",
    "vps.steps.bootstrap",
    "vps.errors.worker_requires_app_peer",
    "vps.manual.review_failed_node_and_retry",
    "vps.source_states.pipeline_running"
  ])
    assert.ok(keys.includes(key), key);
});
