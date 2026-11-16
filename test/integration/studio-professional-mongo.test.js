"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const createApp = require("../../app"),
  services = require("../../services");
const layout = require("../../services/siteLayout");
const { httpClient } = require("../helpers/core-client");
test(
  "Studio: literal editing variables, sandboxed preview, write/code ACL and revision conflicts",
  { timeout: 60000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_studio_professional_20261101" });
    await mongoose.connection.dropDatabase();
    let server;
    try {
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        app_name: "Studio fixture"
      });
      const [admin, writer] = await require("../../models/User").create([
        {
          name: "Studio Admin",
          username: "studio_pro_admin",
          email: "studio-pro@example.invalid",
          passwordHash: "unused",
          role: "admin"
        },
        {
          name: "Studio Writer",
          username: "studio_pro_writer",
          email: "studio-writer@example.invalid",
          passwordHash: "unused",
          role: "user",
          permissions: { admin: ["layout.write"] }
        }
      ]);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      const client = async user =>
        httpClient(
          base,
          (await services.auth.createSession(user, { get: () => "Studio fixture", ip: "127.0.0.1" })).token
        );
      const root = await client(admin),
        limited = await client(writer);
      const runtime = await root.request("/api/admin/layout/studio-runtime");
      assert.equal(runtime.status, 200);
      assert.equal(runtime.payload.data.selfHosted, true);
      assert.equal(runtime.payload.data.licenseKey, "GPL");
      let state = (await root.request("/api/admin/layout")).payload.data;
      const draft = structuredClone(state.draft);
      draft.homepage = {
        enabled: true,
        mode: "full",
        html: '<section><h1>{{siteName}}</h1><p>{{userName}}</p><a href="{{accountUrl}}">Account</a><script>window.parent.__studioEscaped=true</script></section>'
      };
      const saved = await root.request("/api/admin/layout/save", "POST", { revision: state.revision, draft });
      assert.equal(saved.status, 200);
      state = saved.payload.data;
      const preview = await root.request("/api/admin/layout/preview", "POST", {
        draft,
        slot: "homepage",
        edit: true,
        runScripts: true
      });
      assert.equal(preview.status, 200);
      const editable = await root.request(preview.payload.data.url);
      assert.equal(editable.status, 200);
      assert.match(editable.payload, /\{\{siteName\}\}/);
      assert.match(editable.payload, /\{\{accountUrl\}\}/);
      const docResponse = await fetch(base + preview.payload.data.url, {
        headers: {
          cookie: Object.entries(root.jar)
            .map(([key, value]) => key + "=" + value)
            .join("; ")
        }
      });
      const csp = docResponse.headers.get("content-security-policy");
      await docResponse.arrayBuffer();
      assert.match(csp, /sandbox allow-same-origin/);
      assert.match(csp, /script-src 'none'/);
      assert.doesNotMatch(csp, /sandbox allow-scripts/);
      const rendered = await root.request("/api/admin/layout/preview", "POST", {
        draft,
        slot: "homepage",
        edit: false
      });
      const renderedDoc = await root.request(rendered.payload.data.url);
      assert.doesNotMatch(renderedDoc.payload, /\{\{siteName\}\}/);
      assert.match(renderedDoc.payload, /Studio fixture/);
      const authDraft = structuredClone(state.draft);
      authDraft.homepage = layout.defaults().homepage;
      authDraft.systemPages.login.enabled = true;
      authDraft.systemPages.login.title.vi = "Draft-only Auth introduction";
      const authSaved = await limited.request("/api/admin/layout/save", "POST", {
        revision: state.revision,
        draft: authDraft
      });
      assert.equal(authSaved.status, 200);
      state = authSaved.payload.data;
      assert.equal((await layout.publicProject()).systemPages?.login?.enabled || false, false);
      const authPreview = await limited.request("/api/admin/layout/preview", "POST", {
        draft: authDraft,
        slot: "system:login",
        runScripts: true
      });
      assert.equal(authPreview.status, 200);
      const authDocument = await limited.request(authPreview.payload.data.url);
      assert.match(authDocument.payload, /Draft-only Auth introduction/);
      assert.match(authDocument.payload, /id="kt_sign_in_form"/);
      const authHeaders = await fetch(base + authPreview.payload.data.url, {
        headers: {
          cookie: Object.entries(limited.jar)
            .map(([k, v]) => k + "=" + v)
            .join("; ")
        }
      });
      assert.match(authHeaders.headers.get("content-security-policy"), /script-src 'none'/);
      assert.match(authHeaders.headers.get("content-security-policy"), /form-action 'none'/);
      await authHeaders.arrayBuffer();
      assert.equal((await root.request(authPreview.payload.data.url)).status, 404);
      const authPublished = await limited.request("/api/admin/layout/publish", "POST", {
        revision: state.revision,
        note: "Auth introduction"
      });
      assert.equal(authPublished.status, 200);
      state = authPublished.payload.data;
      assert.equal((await layout.publicProject()).systemPages.login.enabled, true);
      assert.equal(
        (await limited.request("/api/admin/layout/save", "POST", { revision: state.revision - 1, draft: authDraft }))
          .status,
        409
      );
      const bad = structuredClone(state.draft);
      bad.js = "window.disallowed=true";
      assert.equal(
        (await limited.request("/api/admin/layout/save", "POST", { revision: state.revision, draft: bad })).status,
        403
      );
      assert.equal(
        (await root.request("/api/admin/layout/save", "POST", { revision: state.revision - 1, draft: state.draft }))
          .status,
        409
      );
      assert.equal((await layout.get()).published.homepage.enabled, false, "saving and previewing do not publish");
    } finally {
      services.realtime.close();
      await services.cache.stop();
      await services.realtimeCluster.stop();
      if (server) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.name === "app_ci_studio_professional_20261101") await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
