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

const scopeFrom = html =>
  html
    .match(/translations\.js\?scope=([\w.-]+)|data-app-i18n-scope="([\w.-]+)"/)
    ?.slice(1)
    .find(Boolean);
const bundleFor = (html, request) => scoped.refresh({ ...request, query: { scope: scopeFrom(html) } });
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
      assert.doesNotMatch(html, /data-core-i18n|data-addon-i18n-json|"messages":/);
      assert.doesNotMatch(raw, /id="app-cookie-consent"|data-cookie-action/);
      if (!scopeFrom(html)) continue;
      const bundle = await bundleFor(html, request);
      assert.ok(Object.keys(bundle.messages).length < 200, page);
      for (const key of Object.keys(bundle.messages))
        assert.ok(
          !/^(log_format|database_explorer|database_governance|core_help|admin_ai|frontend\.admin_updates)\./.test(key),
          page + ": " + key
        );
      if (page === "login") {
        assert.equal(
          bundle.messages["frontend.scripts.your_login_session_has_ended_please_sign_in_again"],
          i18n.translate(lang, "frontend.scripts.your_login_session_has_ended_please_sign_in_again")
        );
        for (const key of [
          "auth.use_recovery_code",
          "auth.use_authenticator_code",
          "login_methods.link_required",
          "login_methods.email_required"
        ])
          assert.equal(bundle.messages[key], i18n.translate(lang, key));
        const key = "frontend.cookie_consent.title";
        assert.equal(bundle.messages[key], i18n.translate(lang, key));
        assert.ok(!raw.includes(bundle.messages[key]));
      }
    }
  }
});
test("Addon pages include their catalog namespace without exposing unrelated modules", async () => {
  for (const lang of ["vi", "en"]) {
    const request = req({ _id: "addon-user", role: "user" }, lang);
    request.originalUrl = "/addons/osint?tab=username";
    const html = scoped.finalize('<main><script src="/js/i18n.js"></script></main>', request);
    const bundle = await bundleFor(html, request);
    assert.equal(bundle.messages["osint.unavailable"], i18n.translate(lang, "osint.unavailable"));
    assert.equal(bundle.messages["osint.usernameHelp"], i18n.translate(lang, "osint.usernameHelp"));
    assert.equal(bundle.messages["table_controls.search"], i18n.translate(lang, "table_controls.search"));
    assert.ok(Object.keys(bundle.messages).every(key => /^(osint|table_controls)\./.test(key)));
    assert.ok(!bundle.messages["database_governance.title"]);
  }
});
test("signed page scopes reject missing/tampered/cross-account/expired grants and revoked Admin role", async () => {
  const html = '<script src="/js/i18n.js"></script><script src="/api/admin/assets/js/admin.js"></script>';
  const bundle = await bundleFor(scoped.finalize(html, req(admin)), req(admin));
  assert.ok(bundle.messages["database_explorer.title"]);
  assert.ok(bundle.messages["database_records.table"]);
  const refresh = (scope, user) => scoped.refresh({ ...req(user), query: { scope } });
  assert.deepEqual((await refresh(bundle.scope, admin)).messages, bundle.messages);
  for (const [scope, user] of [
    [undefined, admin],
    [bundle.scope + "x", admin],
    [bundle.scope, null],
    [bundle.scope, { ...admin, role: "user" }],
    [bundle.scope, { ...admin, _id: "b".repeat(24) }]
  ])
    await assert.rejects(() => refresh(scope, user), { statusCode: 403 });
  const prior = Date.now;
  try {
    Date.now = () => prior() + 25 * 60 * 60 * 1000;
    await assert.rejects(() => refresh(bundle.scope, admin), { statusCode: 403 });
  } finally {
    Date.now = prior;
  }
});
test("AJAX fragments include current page and retained shell translations without unrelated modules", async () => {
  const request = req({ _id: "user", role: "user" });
  request.originalUrl = "/wallet";
  const html = scoped.finalize('<div>Wallet</div><script src="/js/wallet.js"></script>', request, { partial: true });
  const bundle = await bundleFor(html, request);
  assert.ok(bundle.messages["wallet.my_wallet"]);
  assert.ok(bundle.messages["frontend.scripts.try_again"]);
  assert.ok(bundle.messages["frontend.cookie_consent.title"]);
  assert.ok(
    !Object.keys(bundle.messages).some(key => /^(log_format|database_governance|android_automation)\./.test(key))
  );
});
test("late refreshes cannot overwrite a newer page's core or addon translations", async () => {
  const source = fs.readFileSync("public/js/i18n.js", "utf8");
  const requests = [];
  const window = { __appI18nBootstrap: { lang: "vi", scope: "initial", messages: { heading: "Old page" } } };
  const document = { documentElement: { lang: "vi" } };
  vm.runInNewContext(source, {
    window,
    document,
    fetch: (url, options) => new Promise(resolve => requests.push({ url, options, resolve }))
  });
  const app = window.App;
  const pending = app.refreshTranslations();
  const fragment = '<span hidden data-app-i18n-scope="next" data-app-i18n-revision="revision"></span>';
  const controller = new AbortController();
  const next = app.i18n.preparePage(fragment, controller.signal);
  assert.equal(requests[1].options.signal, controller.signal);
  assert.match(requests[1].url, /scope=next$/);
  requests[1].resolve({
    ok: true,
    json: async () => ({
      data: { lang: "en", scope: "next", messages: { heading: "Next page" }, addons: { demo: { name: "Demo" } } }
    })
  });
  const prepared = await next;
  assert.equal(app.t("heading"), "Old page");
  app.i18n.applyPage(prepared);
  requests[0].resolve({ ok: true, json: async () => ({ data: { lang: "vi", messages: { heading: "Stale page" } } }) });
  await pending;
  assert.equal(app.t("heading"), "Next page");
  assert.equal(app.i18n.addonMessages("demo").name, "Demo");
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
    const scope = scopeFrom(html);
    assert.ok(scope);
    assert.doesNotMatch(html, /data-core-i18n|data-addon-i18n-json|"messages":|frontend\.scripts\.try_again/);
    const boot = await fetch(origin + "/api/system/translations.js?scope=" + scope);
    assert.equal(boot.status, 200);
    assert.match(boot.headers.get("content-type"), /application\/javascript/);
    assert.equal(boot.headers.get("cache-control"), "private, no-store");
    assert.equal(boot.headers.get("cross-origin-resource-policy"), "same-origin");
    const window = {};
    vm.runInNewContext(await boot.text(), { window });
    const bundle = window.__appI18nBootstrap;
    assert.ok(Object.keys(bundle.messages).length < 100);
    assert.ok(!Object.keys(bundle.messages).some(key => key.startsWith("table_presentation.")));
    assert.ok(bundle.messages["frontend.scripts.try_again"]);
    assert.ok(!bundle.messages["log_format.cache_initialized"]);
    const crossSite = await fetch(origin + "/api/system/translations.js?scope=" + scope, {
      headers: { "Sec-Fetch-Site": "cross-site" }
    });
    assert.equal(crossSite.status, 403);
    assert.equal((await fetch(origin + "/api/system/translations.js")).status, 403);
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
    assert.equal(JSON.stringify((await refreshed.json()).data.messages), JSON.stringify(bundle.messages));
    const fragment = await (await fetch(origin + "/wallet")).text();
    assert.doesNotMatch(fragment, /data-core-i18n|data-addon-i18n-json|"messages":|wallet\.my_wallet/);
    const wallet = (await (await fetch(origin + "/api/system/translations?scope=" + scopeFrom(fragment))).json()).data;
    assert.ok(wallet.messages["wallet.my_wallet"]);
    assert.ok(!wallet.messages["log_format.cache_initialized"]);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("addon dictionary scopes recheck role, purchase and package revision", async t => {
  const manager = require("../../services/addons/manager");
  const commerce = require("../../services/commerceAccess");
  const replicas = require("../../services/addons/replicas");
  const addonI18n = require("../../services/addons/i18n");
  const doc = { _id: "demo", digest: "v1", enabled: true, manifest: { access: "moderator" } };
  const user = { _id: "addon-user", role: "moderator" };
  let entitled = true;
  t.mock.method(manager, "get", async id => {
    assert.equal(id, doc._id);
    return doc;
  });
  t.mock.method(commerce, "enforce", async () => {
    if (!entitled) throw Object.assign(new Error("purchase required"), { statusCode: 403 });
  });
  t.mock.method(replicas, "ensure", async () => {});
  t.mock.method(addonI18n, "bundle", async (_, lang) => ({ name: lang === "en" ? "Private addon" : "Riêng tư" }));

  const request = {
    ...req(user, "en"),
    originalUrl: "/addons/demo",
    frontendI18nAddon: { id: doc._id, digest: doc.digest }
  };
  const html = scoped.finalize('<script src="/js/i18n.js"></script>', request);
  assert.doesNotMatch(html, /Private addon|"messages":|data-addon-i18n-json/);
  const bundle = await bundleFor(html, request);
  assert.deepEqual(bundle.addons, { demo: { name: "Private addon" } });
  await assert.rejects(() => bundleFor(html, req(null)), { statusCode: 403 });
  await assert.rejects(() => bundleFor(html, req({ ...user, role: "user" })), { statusCode: 403 });
  entitled = false;
  await assert.rejects(() => bundleFor(html, request), { statusCode: 403 });
  entitled = true;
  doc.digest = "v2";
  await assert.rejects(() => bundleFor(html, request), { statusCode: 404 });
});

test("public native view selects translations from its declared browser script", async t => {
  const manager = require("../../services/addons/manager");
  const native = require("../../services/addons/native");
  const doc = { _id: "food-order", digest: "v1", enabled: true };
  t.mock.method(manager, "get", async () => doc);
  const asset = t.mock.method(native, "asset", async (addon, file, user) => {
    assert.equal(addon, doc);
    assert.equal(file, "public/menu.js");
    assert.equal(user, null);
    return Buffer.from('App.t("food_order.guest.count_one");');
  });
  const request = {
    ...req(null),
    originalUrl: "/share/food-order",
    frontendI18nNative: { id: doc._id, digest: doc.digest, assets: ["public/menu.js"] }
  };
  const html = scoped.finalize(
    '<script src="/js/i18n.js"></script><script src="/api/addons/food-order/assets/public/menu.js?v=1"></script>' +
      '<script src="/api/addons/food-order/assets/public/unlisted.js"></script>',
    request
  );
  assert.doesNotMatch(html, /"messages":|food_order\.guest\.count_one/);
  const bundle = await bundleFor(html, request);
  assert.equal(asset.mock.callCount(), 1);
  assert.equal(bundle.messages["food_order.guest.count_one"], i18n.translate("vi", "food_order.guest.count_one"));
  assert.deepEqual(Object.keys(bundle.messages), ["food_order.guest.count_one"]);
  assert.equal(bundle.addons, undefined);
});

test("lazy CI/CD designer gets the full workflow catalog on Admin loads and AJAX navigation", async () => {
  const entry = "/api/admin/assets/js/admin.js";
  const html = '<script src="/js/i18n.js"></script><script src="' + entry + '?v=1"></script>';
  const keys = [...i18n.flattenKeys(i18n.baseDictionary("vi"))].filter(key => key.startsWith("workflow_studio."));
  for (const name of ["files", "tests", "quick_edit", "sync_prompt", "steps_search", "run_file", "live", "manual"])
    assert.ok(keys.includes("workflow_studio." + name), name);
  for (const lang of ["vi", "en"]) {
    const request = req(admin, lang);
    request.originalUrl = "/admin?tab=core&coreTab=githubCenter&ciStudio=1";
    for (const partial of [false, true]) {
      const { messages } = await bundleFor(scoped.finalize(html, request, { partial }), request);
      for (const key of keys) {
        assert.ok(i18n.has(lang, key), lang + ": " + key);
        assert.equal(messages[key], i18n.translate(lang, key), lang + ": " + key);
      }
    }
  }
  assert.ok(!scoped.select(["/js/scripts.js"]).some(key => key.startsWith("workflow_studio.")));
});

test("lazy API management translations survive adjacent empty string literals", () => {
  const keys = scoped.select(["/api/admin/assets/js/api-management.js"]);
  for (const key of ["frontend.api_management.all_keys", "frontend.api_management.key_status", "frontend.admin.active"])
    assert.ok(keys.includes(key), key);
});
test("VPS lifecycle lazy renderer includes its complete scoped operation/form/help translations", () => {
  const keys = scoped.select(["/api/admin/assets/js/core-platform-loadbalancer.js"]);
  assert.ok(!scoped.select(["/api/admin/assets/js/core-platform.js"], [], [], true).includes("vps.bootstrap_help"));
  for (const key of [
    "vps.title",
    "vps.bootstrap_help",
    "vps.confirm_enroll",
    "vps.continue_ssh",
    "vps.health_states.ready",
    "vps.metrics.ready",
    "vps.errors.invalid_private_key",
    "vps.errors.invalid_fingerprint",
    "vps.steps.bootstrap",
    "vps.errors.worker_requires_app_peer",
    "vps.manual.review_failed_node_and_retry",
    "vps.source_states.pipeline_running"
  ])
    assert.ok(keys.includes(key), key);
});

test("managed table translations are scoped to Admin assets", () => {
  const publicKeys = scoped.select(["/js/ui-components.js"]);
  assert.ok(!publicKeys.some(key => key.startsWith("table_presentation.")));
  const adminKeys = scoped.select(["/api/admin/assets/js/ui-admin.js"]);
  for (const key of ["loading", "page_size", "go_to", "load_more"])
    assert.ok(adminKeys.includes("table_presentation." + key), key);
});
