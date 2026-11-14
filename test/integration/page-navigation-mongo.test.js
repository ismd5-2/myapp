"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const AuthSession = require("../../models/AuthSession");
const auth = require("../../services/auth");
const native = require("../../services/addons/native");
const manager = require("../../services/addons/manager");
const { httpClient } = require("../helpers/core-client");
const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/.test(uri);

test(
  "N2 navigation contract: real sessions, published pages, installed standalone addon, guards and unchanged native/API transports",
  { skip: !isolated && "requires disposable CI MongoDB", timeout: 90000 },
  async () => {
    const previous = { configs: globalThis.configs, root: process.env.ADDON_ROOT };
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "navigation-n2-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(uri, { dbName: "app_ci_navigation_n2", maxPoolSize: 4 });
    await mongoose.connection.dropDatabase();
    globalThis.configs = {
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      maintenance: false,
      app_name: "QuangIT"
    };
    const people = await User.create(
      [
        { name: "N2 Admin", email: "n2-admin@example.invalid", username: "n2_admin", role: "admin" },
        { name: '<img src=x onerror="bad()">', email: "n2-user@example.invalid", username: "n2_user", role: "user" },
        {
          name: "N2 Reader",
          email: "n2-reader@example.invalid",
          username: "n2_reader",
          role: "user",
          permissions: { admin: ["users.read"] }
        }
      ].map(u => ({ ...u, passwordHash: "unused-fixture-hash", settings: { loginAlerts: false } }))
    );
    const sessions = [];
    for (const user of people)
      sessions.push(await auth.createSession(user, { cookies: {}, ip: "127.0.0.1", get: () => "N2 test" }));
    const server = createApp().listen(0, "127.0.0.1");
    await new Promise(r => server.once("listening", r));
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs.site_url = base;
    const clients = [];
    for (const s of sessions) clients.push(await httpClient(base, s.token));
    const ajax = { "X-Requested-Page": "ajax" };
    let cases = 0;
    const get = async (p, user = null, headers = {}, method = "GET") => {
      cases++;
      return fetch(base + p, {
        method,
        redirect: "manual",
        headers: {
          ...(user == null
            ? {}
            : {
                cookie: Object.entries(clients[user].jar)
                  .map(([key, value]) => key + "=" + value)
                  .join("; ")
              }),
          ...headers
        }
      });
    };
    try {
      for (const lang of ["vi", "en"]) {
        for (const [p, scope] of [
          ["/app", "protected"],
          ["/wallet", "protected"],
          ["/wallet/deposits", "protected"],
          ["/shop", "protected"],
          ["/affiliate", "protected"],
          ["/profile?tab=security", "protected"],
          ["/admin?tab=users", "protected"],
          ["/addons/manage", "protected"],
          ["/", "appearance"]
        ]) {
          const actor = p.startsWith("/admin") ? 0 : 1;
          const full = await get(p, actor, { "accept-language": lang });
          const fullHtml = await full.text();
          assert.equal(full.status, 200, p);
          assert.match(fullHtml, /<!doctype html>/i);
          assert.ok(fullHtml.includes('name="app-csp-scope" content="' + scope + '"'));
          assert.equal(full.headers.get("x-app-page-mode"), null);
          const part = await get(p, actor, {
            ...ajax,
            "accept-language": lang,
            "X-App-From-Scope": scope,
            "X-App-From-Layout": "metronic"
          });
          const html = await part.text();
          assert.equal(part.status, 200, p + " " + html.slice(0, 100));
          assert.equal(part.headers.get("x-app-page-mode"), "fragment");
          assert.equal(part.headers.get("x-app-csp-scope"), scope);
          assert.equal(part.headers.get("x-app-fragment-target"), "#kt_app_content_container");
          assert.ok(part.headers.get("x-app-page-title"));
          if (p === "/") assert.equal(part.headers.get("link"), full.headers.get("link"));
          assert.doesNotMatch(html, /<!doctype|<html\b/i);
        }
      }
      const otherScope = await get("/profile", 1, { ...ajax, "X-App-From-Scope": "appearance" });
      assert.equal(otherScope.headers.get("x-app-page-mode"), "document");
      assert.match(await otherScope.text(), /<!doctype/i);
      const guest = await get("/app", null, ajax);
      assert.equal(guest.status, 401);
      assert.equal(guest.headers.get("x-app-page-mode"), "native");
      assert.match((await guest.json()).data.redirect, /^\/auth\/login\?redirect=/);
      const loginRedirect = await get("/app");
      assert.equal(loginRedirect.status, 302);
      assert.match(loginRedirect.headers.get("location"), /^\/auth\/login\?redirect=/);
      const deniedPage = await get("/admin?tab=users", 1, { accept: "text/html" });
      assert.equal(deniedPage.status, 403);
      assert.match(deniedPage.headers.get("content-type"), /^text\/html/);
      const deniedHtml = await deniedPage.text();
      assert.match(deniedHtml, /card card-flush/);
      assert.match(deniedHtml, />403<\/span>/);
      const denied = await get("/admin", 1, ajax);
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("x-app-page-mode"), "native");
      const reader = await get("/admin?tab=users", 2, ajax);
      assert.equal(reader.status, 200);
      assert.equal(reader.headers.get("x-app-page-mode"), "fragment");
      assert.equal((await get("/api/admin/site-settings", 2, ajax)).status, 403);
      const forbiddenApi = await get("/api/admin/site-settings", 1, { accept: "text/html" });
      assert.equal(forbiddenApi.status, 403);
      assert.match(forbiddenApi.headers.get("content-type"), /application\/json/);
      assert.equal((await forbiddenApi.json()).code, 403);
      const oldSettings = await get("/settings", 1, ajax);
      assert.equal(oldSettings.status, 302);
      assert.equal(oldSettings.headers.get("x-app-page-mode"), "native");
      assert.equal(oldSettings.headers.get("location"), "/profile?tab=security");
      const unknown = await get("/not-a-page", 1, ajax);
      assert.equal(unknown.status, 404);
      assert.equal(unknown.headers.get("x-app-page-mode"), "native");

      const Layout = require("../../models/SiteLayout");
      await Layout.create({
        _id: "site",
        published: {
          pages: [
            {
              slug: "about",
              enabled: true,
              visibility: "public",
              title: "Giới thiệu 🧭",
              html: "<h1>Published custom page</h1>"
            },
            {
              slug: "private",
              enabled: true,
              visibility: "authenticated",
              title: "Private",
              html: "<p>Private custom page</p>"
            }
          ]
        }
      });
      const custom = await get("/p/about", null, ajax);
      assert.equal(custom.status, 200);
      assert.equal(custom.headers.get("x-app-page-mode"), "fragment");
      assert.equal(decodeURIComponent(custom.headers.get("x-app-page-title")), "Giới thiệu 🧭");
      assert.match(await custom.text(), /Published custom page/);
      const privatePage = await get("/p/private", null, ajax);
      assert.equal(privatePage.status, 302);
      assert.equal(privatePage.headers.get("x-app-page-mode"), "native");

      const seo = require("../../services/seoValidation").defaults();
      seo.enabled = true;
      seo.redirects = [{ from: "/old-about", to: "/p/about", status: 308 }];
      await require("../../models/SiteSeo").create({ _id: "site", draft: seo, published: seo });
      const seoRedirect = await get("/old-about", null, ajax);
      assert.equal(seoRedirect.status, 308);
      assert.equal(seoRedirect.headers.get("location"), "/p/about");
      assert.equal(seoRedirect.headers.get("x-app-page-mode"), "native");
      const buffer = await require("../../services/addons/example")("personal-profile");
      const inspected = await manager.inspect(buffer.toString("base64"));
      await manager.install(
        {
          archive: buffer.toString("base64"),
          digest: inspected.digest,
          capabilityApproval: inspected.capabilityDiff.fingerprint
        },
        people[0]._id,
        { source: "library" }
      );
      await manager.enabled("personal-profile", true);
      let state = (await clients[0].request("/api/addons/personal-profile/me")).payload.data;
      state.draft.slug = "n2-public-owner";
      state.draft.title = "Standalone published 🧭";
      state = (
        await clients[0].request("/api/addons/personal-profile/draft", "PUT", {
          version: state.version,
          content: state.draft
        })
      ).payload.data;
      const published = await clients[0].request("/api/addons/personal-profile/publish", "POST", {
        version: state.version,
        confirm: true
      });
      assert.equal(published.status, 200, JSON.stringify(published.payload));
      assert.equal(
        (await clients[0].request("/api/addons/personal-profile/homepage", "PUT", { enabled: true, confirm: true }))
          .status,
        200
      );
      for (const p of ["/", "/share/personal-profile/n2-public-owner"]) {
        for (const headers of [
          {},
          ajax,
          { ...ajax, "X-App-From-Scope": "appearance", "X-App-From-Layout": "metronic" }
        ]) {
          const res = await get(p, null, headers);
          const html = await res.text();
          assert.equal(res.status, 200);
          assert.match(html, /<!doctype html>/i);
          assert.match(html, /Standalone published/);
          assert.doesNotMatch(html, /id="kt_app_content_container"/);
          assert.equal(res.headers.get("x-app-page-mode"), headers["X-Requested-Page"] ? "document" : null);
          if (headers["X-Requested-Page"]) assert.equal(res.headers.get("x-app-layout"), "standalone");
          assert.match(res.headers.get("content-security-policy"), /frame-src https:\/\/www.youtube-nocookie.com/);
        }
      }
      const landing = await get("/addons/personal-profile", 0, ajax);
      assert.equal(landing.status, 200);
      assert.equal(landing.headers.get("x-app-page-mode"), "fragment");
      const preview = await get("/api/addons/personal-profile/preview", 0, ajax);
      assert.equal(preview.status, 200);
      assert.equal(preview.headers.get("x-app-page-mode"), null);
      assert.match(await preview.text(), /<!doctype/i);
      const forbiddenPreview = await get("/api/addons/personal-profile/preview", null, ajax);
      assert.equal(forbiddenPreview.status, 401);
      await manager.access("personal-profile", "admin");
      const addonDenied = await get("/addons/personal-profile", 1, ajax);
      assert.equal(addonDenied.status, 404);
      assert.equal(addonDenied.headers.get("x-app-page-mode"), "native");

      for (const p of ["/api/auth/me", "/api/fragments/section/settings/profile", "/api/addons/personal-profile/me"]) {
        const api = await get(p, 0, ajax);
        assert.equal(api.status, 200, p);
        assert.equal(api.headers.get("x-app-page-mode"), null);
        assert.match(api.headers.get("content-type"), /^application\/json/);
      }
      const download = await get("/api/admin/addons/examples/personal-profile.zip", 0, ajax);
      assert.equal(download.status, 200);
      assert.equal(download.headers.get("x-app-page-mode"), null);
      assert.match(download.headers.get("content-disposition"), /^attachment/);
      assert.ok((await download.arrayBuffer()).byteLength > 0);
      for (const p of ["/robots.txt", "/sitemap.xml", "/manifest.webmanifest", "/js/home.js"]) {
        const normal = await get(p);
        const withAjax = await get(p, null, ajax);
        assert.equal(withAjax.status, normal.status, p);
        assert.equal(withAjax.headers.get("x-app-page-mode"), null);
        assert.equal(await withAjax.text(), await normal.text(), p);
      }
      const oauthNormal = await get("/api/auth/social/unknown/callback");
      const oauthAjax = await get("/api/auth/social/unknown/callback", null, ajax);
      assert.equal(oauthAjax.status, oauthNormal.status);
      assert.equal(oauthAjax.headers.get("location"), oauthNormal.headers.get("location"));
      assert.equal(oauthAjax.headers.get("x-app-page-mode"), null);
      const csrfRejected = await fetch(base + "/api/auth/password/forgot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: "n2-user@example.invalid" })
      });
      assert.equal(csrfRejected.status, 403);
      assert.equal(csrfRejected.headers.get("x-app-page-mode"), null);

      const forced = await auth.verifySession(sessions[1].token);
      await User.updateOne({ _id: people[1]._id }, { $set: { "accountControl.forcePasswordChange": true } });
      const force = await get("/app", 1, ajax);
      assert.equal(force.status, 403);
      assert.equal(force.headers.get("x-app-page-mode"), "native");
      assert.equal((await force.json()).data.redirect, "/profile?tab=security&forcePassword=1");
      const recovery = await get("/profile?tab=security", 1, ajax);
      assert.equal(recovery.status, 200);
      await User.updateOne({ _id: people[1]._id }, { $set: { "accountControl.forcePasswordChange": false } });
      await AuthSession.updateOne({ _id: forced.sessionId }, { $set: { expiresAt: new Date(0) } });
      const stale = await get("/app", 1, ajax);
      assert.equal(stale.status, 401);
      assert.equal(stale.headers.get("x-app-page-mode"), "native");
      assert.match(stale.headers.get("set-cookie"), /auth_token=;/);
      globalThis.configs.maintenance = true;
      const maintenance = await get("/app", null, ajax);
      assert.equal(maintenance.status, 503);
      assert.equal(maintenance.headers.get("x-app-page-mode"), "native");
      assert.ok(maintenance.headers.get("retry-after"));
      assert.equal((await get("/app", 0, ajax)).status, 200);
      globalThis.configs.maintenance = false;
      globalThis.configs.setup_completed = false;
      await User.deleteMany({});
      const setup = await get("/setup", null, ajax);
      assert.equal(setup.status, 200);
      assert.equal(setup.headers.get("x-app-page-mode"), "native");
      const setupHtml = await setup.text();
      assert.equal(/name="app-csp-scope" content="([^"]+)"/.exec(setupHtml)?.[1], setup.headers.get("x-app-csp-scope"));
      assert.equal(setup.headers.get("x-app-csp-scope"), "appearance");
      console.log(
        JSON.stringify({
          status: "PASS",
          httpRequests: cases,
          auth: "real JWT + AuthSession/User in disposable MongoDB",
          addon: "real installed Personal Profile + native dispatcher",
          locales: ["vi", "en"]
        })
      );
    } finally {
      await native.stop();
      await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
      globalThis.configs = previous.configs;
      if (previous.root == null) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous.root;
    }
  }
);
