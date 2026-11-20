"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const navigation = require("../../services/pageNavigation");
const view = require("../../services/view");

test("encoded titles survive Unicode boundaries, lone surrogates and header injection", () => {
  const title = "Ứng dụng 🧭".repeat(40) + "\r\nInjected: yes\0\ud800";
  const value = decodeURIComponent(navigation.encoded(title, 180));
  assert.equal(Array.from(value).length, 180);
  assert.doesNotMatch(value, /[\r\n\0]/);
  assert.doesNotThrow(() => navigation.encoded("x\ud800"));
  assert.equal(decodeURIComponent(navigation.encoded("A\r\nB\0")), "A  B ");
});

test("page requests exclude API/resource transports and non-GET methods", () => {
  for (const path of [
    "/api/auth/me",
    "/api",
    "/js/home.js",
    "/custom/custom.js",
    "/robots.txt",
    "/manifest.webmanifest",
    "/.well-known/assetlinks.json",
    "/share/url/demo",
    "/download/archive"
  ]) {
    assert.equal(navigation.isRequest({ method: "GET", originalUrl: path, get: () => "ajax" }), false, path);
  }
  for (const method of ["POST", "PUT", "DELETE"]) {
    assert.equal(navigation.isRequest({ method, originalUrl: "/app", get: () => "ajax" }), false);
  }
  assert.equal(navigation.isRequest({ method: "GET", originalUrl: "/app?tab=x", get: () => "ajax" }), true);
  assert.equal(navigation.isRequest({ method: "HEAD", originalUrl: "/profile", get: () => "ajax" }), true);
});

test("real HTML renderer reports fragment/document metadata and keeps transport/error fallbacks native", async t => {
  const previous = globalThis.configs;
  globalThis.configs = { setup_completed: true, analytics_enabled: false, app_name: "QuangIT" };
  t.after(() => {
    globalThis.configs = previous;
  });
  const app = express();
  app.use(require("../../middleware/securityHeaders"));
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.use((req, res, next) => {
    req.csrfToken = () => "test";
    req.user = { _id: "a".repeat(24), name: '<img src=x onerror="bad()">', role: "admin", createdAt: new Date(0) };
    next();
  });
  app.get(
    "/app",
    view.page("mobile/home", req => req.t("mobile.home_title"))
  );
  app.get("/profile", view.page("profile", "Hồ sơ 🧭"));
  app.get("/addons/manage", view.page("addons/manage", "Utilities"));
  app.get("/auth/login", view.page("login", "Login"));
  app.get(
    "/p/tool",
    view.content("Tiện ích 🧭", {}, data => "<section>" + data.t("common.success") + "</section>")
  );
  app.get(
    "/p/broken",
    view.content("Broken", {}, () => "<!-- prefix --><!doctype html><html><head></head><body>Standalone</body></html>")
  );
  app.post(
    "/p/action",
    view.content("Action", {}, () => "<section>Legacy action</section>")
  );
  app.get(
    "/p/status",
    view.content("Missing", {}, (data, req) => {
      req.res.status(404);
      return "<!doctype html><html><body>Missing</body></html>";
    })
  );
  app.get(
    "/p/json-type",
    (req, res, next) => {
      res.type("application/json");
      next();
    },
    view.content("Wrong type", {}, () => "<p>HTML</p>")
  );
  app.get("/fault", (req, res, next) => next(new (require("../../services/appError"))(500, "errors.internal")));
  app.get("/missing", (req, res, next) => next(new (require("../../services/appError"))(404, "errors.page_not_found")));
  app.get("/api/sample", (req, res) => res.apiSuccess({ okay: true }));
  app.get(
    "/api/render-compatibility",
    view.content("Legacy API", {}, () => "<section>Legacy API HTML</section>")
  );
  app.use(require("../../middleware/errorHandler"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  t.after(() => new Promise(r => server.close(r)));
  const base = "http://127.0.0.1:" + server.address().port;
  const get = (path, headers = {}, method = "GET") => fetch(base + path, { method, headers, redirect: "manual" });
  const ajax = { "X-Requested-Page": "ajax" };
  for (const lang of ["vi", "en"]) {
    const full = await get("/app", { "accept-language": lang });
    const fullHtml = await full.text();
    assert.match(fullHtml, /<!doctype html>/i);
    assert.match(fullHtml, /name="app-layout" content="metronic"/);
    assert.equal(full.headers.get("x-app-page-mode"), null);
    assert.match(full.headers.get("vary"), /X-Requested-Page/i);
    const part = await get("/app", {
      ...ajax,
      "accept-language": lang,
      "X-App-From-Layout": "metronic",
      "X-App-From-Scope": "protected"
    });
    const html = await part.text();
    assert.equal(part.status, 200);
    assert.match(part.headers.get("content-type"), /^text\/html/);
    assert.equal(part.headers.get("x-app-page-version"), "2");
    assert.equal(part.headers.get("x-app-page-mode"), "fragment");
    assert.equal(part.headers.get("x-app-layout"), "metronic");
    assert.equal(part.headers.get("x-app-fragment-target"), "#kt_app_content_container");
    assert.equal(part.headers.get("x-app-csp-scope"), "protected");
    assert.equal(
      decodeURIComponent(part.headers.get("x-app-page-title")),
      require("../../services/i18n").translate(lang, "mobile.home_title")
    );
    assert.doesNotMatch(html, /<!doctype|<html\b/i);
    assert.match(part.headers.get("cache-control"), /private.*no-store/);
    assert.match(part.headers.get("content-security-policy"), /'nonce-/);
    assert.doesNotMatch(part.headers.get("content-security-policy"), /script-src [^;]*'unsafe-inline'/);
  }
  for (const headers of [
    { "X-App-From-Scope": "appearance" },
    { "X-App-From-Layout": "standalone" },
    { "X-App-From-Scope": "protected, profile" }
  ]) {
    const res = await get("/app", { ...ajax, ...headers });
    assert.equal(res.headers.get("x-app-page-mode"), "document");
    assert.equal(res.headers.get("x-app-fragment-target"), null);
    assert.equal(res.headers.get("x-app-page-title"), null);
    assert.match(await res.text(), /<!doctype html>/i);
  }
  for (const path of ["/profile", "/addons/manage"]) {
    const res = await get(path, { ...ajax, "X-App-From-Scope": "protected", "X-App-From-Layout": "metronic" });
    assert.equal(res.headers.get("x-app-csp-scope"), "protected");
    assert.equal(res.headers.get("x-app-page-mode"), "fragment");
    assert.doesNotMatch(res.headers.get("content-security-policy"), /script-src [^;]*'unsafe-inline'/);
  }
  const profile = await get("/profile", ajax);
  assert.equal(profile.headers.get("x-app-csp-scope"), "protected");
  assert.equal(decodeURIComponent(profile.headers.get("x-app-page-title")), "Hồ sơ 🧭");
  const profileHtml = await profile.text();
  assert.ok(!profileHtml.includes('<img src=x onerror="bad()">'));
  assert.match(profileHtml, /&lt;img/);
  const addon = await get("/p/tool", ajax);
  assert.equal(addon.headers.get("x-app-page-mode"), "fragment");
  assert.equal(addon.headers.get("x-app-csp-scope"), "appearance");
  assert.equal(decodeURIComponent(addon.headers.get("x-app-page-title")), "Tiện ích 🧭");
  const bad = await get("/p/broken", ajax);
  assert.equal(bad.status, 409);
  assert.equal(bad.headers.get("x-app-page-mode"), "native");
  assert.equal(await bad.text(), "");
  const auth = await get("/auth/login", ajax);
  assert.equal(auth.headers.get("x-app-page-mode"), "document");
  assert.equal(auth.headers.get("x-app-layout"), "standalone");
  assert.match(await auth.text(), /<!doctype/i);
  for (const [path, code] of [
    ["/fault", 500],
    ["/missing", 404]
  ]) {
    const res = await get(path, ajax);
    assert.equal(res.status, code);
    assert.equal(res.headers.get("x-app-page-mode"), "native");
    assert.equal(res.headers.get("x-app-page-title"), null);
  }
  const api = await get("/api/sample", ajax);
  assert.equal(api.headers.get("x-app-page-mode"), null);
  assert.match(api.headers.get("content-type"), /^application\/json/);
  assert.equal((await api.json()).data.okay, true);
  const legacy = await get("/api/render-compatibility", ajax);
  assert.equal(legacy.headers.get("x-app-page-mode"), null);
  assert.equal(decodeURIComponent(legacy.headers.get("x-app-page-title")), "Legacy API");
  assert.equal(await legacy.text(), "<section>Legacy API HTML</section>");
  const action = await get("/p/action", ajax, "POST");
  assert.equal(action.headers.get("x-app-page-mode"), null);
  assert.equal(await action.text(), "<section>Legacy action</section>");
  const status = await get("/p/status", ajax);
  assert.equal(status.status, 404);
  assert.equal(status.headers.get("x-app-page-mode"), "native");
  const wrongType = await get("/p/json-type", ajax);
  assert.equal(wrongType.status, 409);
  assert.equal(wrongType.headers.get("x-app-page-mode"), "native");
  const longUrl = await get("/p/tool?q=" + "x".repeat(4500), ajax);
  assert.equal(longUrl.status, 200);
  assert.equal(longUrl.headers.get("x-app-page-mode"), "fragment");
  assert.equal(
    longUrl.headers.get("x-app-page-url"),
    null,
    "omit oversized URLs rather than sending truncated navigation targets"
  );
  const head = await get("/app", ajax, "HEAD");
  assert.equal(head.headers.get("x-app-page-mode"), "fragment");
  assert.equal(await head.text(), "");
});
