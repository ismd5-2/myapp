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
      const [admin, writer, publisher] = await require("../../models/User").create([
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
        },
        {
          name: "Studio Publisher",
          username: "studio_publisher",
          email: "publisher@example.invalid",
          passwordHash: "unused",
          role: "user",
          permissions: { admin: ["layout.read", "layout.publish"] }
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
        limited = await client(writer),
        approves = await client(publisher);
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
      draft.design.primary = "#1234";
      const saved = await root.request("/api/admin/layout/save", "POST", { revision: state.revision, draft });
      assert.equal(saved.status, 200);
      state = saved.payload.data;
      const preview = await root.request("/api/admin/layout/preview", "POST", {
        draft,
        slot: "homepage",
        edit: true,
        theme: "dark",
        runScripts: true
      });
      assert.equal(preview.status, 200);
      const editable = await root.request(preview.payload.data.url);
      assert.equal(editable.status, 200);
      assert.equal(state.draft.design.primary, "#11223344");
      const colorStyle = "--bs-primary:#11223344;--bs-primary-rgb:17,34,51;";
      assert.ok(editable.payload.includes(colorStyle));
      assert.ok(!(await layout.asset("css")).includes(colorStyle));
      assert.match(editable.payload, /<html[^>]+data-bs-theme="dark"/);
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
      const previewClient = require("node:crypto").randomUUID();
      const rendered = await root.request("/api/admin/layout/preview", "POST", {
        draft,
        slot: "homepage",
        edit: false,
        theme: "unsupported",
        previewClient,
        previewNumber: 2
      });
      const late = await root.request("/api/admin/layout/preview", "POST", {
        draft,
        slot: "all",
        previewClient,
        previewNumber: 1
      });
      assert.equal(late.status, 409);
      const renderedDoc = await root.request(rendered.payload.data.url);
      assert.doesNotMatch(renderedDoc.payload, /\{\{siteName\}\}/);
      assert.match(renderedDoc.payload, /Studio fixture/);
      assert.doesNotMatch(renderedDoc.payload, /data-bs-theme="unsupported"/);
      const fullDraft = structuredClone(draft);
      Object.assign(fullDraft.design, { toolbar: false, bodyClass: "studio-home-proof" });
      fullDraft.header = { enabled: true, mode: "full", html: '<span id="draft-top">Top</span>' };
      fullDraft.footer = { enabled: true, mode: "full", html: '<span id="draft-end">End</span>' };
      fullDraft.head = "<script>window.studioHead=true</script>";
      const homePreview = async (sample, renderMode = "metronic", simulation) => {
        const result = await root.request("/api/admin/layout/preview", "POST", {
          draft: sample,
          slot: "all",
          theme: "dark",
          simulation,
          renderMode
        });
        assert.equal(result.status, 200);
        const r = await root.request(result.payload.data.url);
        assert.equal(r.status, 200);
        return r.payload;
      };
      const homeFrame = await homePreview(fullDraft);
      for (const marker of [
        'data-bs-theme="dark"',
        "data-studio-full-preview",
        'id="kt_app_wrapper"',
        'id="kt_app_content_container"',
        "data-custom-homepage",
        'id="draft-top"',
        'id="draft-end"',
        "studio-home-proof",
        "/css/home.css",
        colorStyle
      ])
        assert.ok(homeFrame.includes(marker), marker);
      assert.doesNotMatch(
        homeFrame,
        /<script\b|csrf-token|app-navbar|Studio Admin|custom\/custom\.css|\/socket\.io\//i
      );
      assert.match(homeFrame, /href="\/auth\/login"/);
      const defaultFrame = await homePreview(layout.defaults());
      assert.match(defaultFrame, /id="kt_app_header_container"/);
      assert.match(defaultFrame, /<section class="portfolio-home home-landscape">/);
      assert.match(defaultFrame, /<h1 class="home-name">/);
      assert.match(defaultFrame, /portfolio-footer/);
      assert.doesNotMatch(defaultFrame, /<script\b|csrf-token/i);
      const sample = structuredClone(fullDraft);
      sample.header.html = "<nav>{{navigation}}</nav><span>{{userName}}</span>";
      sample.navigation = [{ label: "Tour", href: "/p/tour", newTab: false }];
      const tour = {
        slug: "tour",
        enabled: true,
        visibility: "public",
        mode: "full",
        title: "Walking tour",
        description: "A riverside walk",
        html: '<h1>{{pageTitle}}</h1><a href="{{accountUrl}}">Account</a>'
      };
      sample.pages = [
        tour,
        {
          ...tour,
          slug: "club",
          visibility: "authenticated",
          title: "Member page",
          html: "<h1>Club article</h1> {{userName}}"
        },
        { ...tour, slug: "hidden", enabled: false, html: "Unreleased article" }
      ];
      const previewAs = async (slug, viewer = "guest", lang = "en") =>
        homePreview(sample, "metronic", { slug, viewer, lang, user: { name: "Ignored", role: "admin" } });
      const publicPage = await previewAs("tour");
      for (const value of [
        'lang="en"',
        'href="/p/tour"',
        "<h1>Walking tour</h1>",
        "A riverside walk",
        'href="/auth/login"',
        'data-app-authenticated="false"'
      ])
        assert.ok(publicPage.includes(value), value);
      assert.doesNotMatch(publicPage, /data-custom-homepage|Studio Admin|Ignored/);
      const denied = await previewAs("club");
      assert.match(denied, /href="\/auth\/login\?redirect=%2Fp%2Fclub"/);
      assert.doesNotMatch(denied, /Club article|Member page/);
      const member = await previewAs("club", "member");
      assert.match(member, /Club article/);
      assert.match(member, /Sample member/);
      assert.match(member, /data-app-authenticated="true"/);
      assert.doesNotMatch(member, /Studio Admin|Ignored|<script\b|csrf-token|data-app-full-admin="true"/i);
      const viPage = await previewAs("tour", "member", "vi");
      assert.match(viPage, /lang="vi"/);
      assert.match(viPage, /href="\/profile"/);
      assert.match(viPage, /Thành viên mẫu/);
      const disabled = await previewAs("hidden", "member");
      assert.match(disabled, /data-studio-page="missing"/);
      assert.doesNotMatch(disabled, /Unreleased article|data-custom-homepage/);
      assert.doesNotMatch(await previewAs("club", "admin"), /Club article/);
      assert.deepEqual((await layout.get()).draft, state.draft);
      const quickFrame = await homePreview(fullDraft, "quick");
      assert.match(quickFrame, /id="appearance-preview-content"/);
      assert.doesNotMatch(quickFrame, /id="kt_app_wrapper"/);
      assert.equal((await layout.get()).revision, state.revision);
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
        runScripts: false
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
      const publish = "/api/admin/layout/publish";
      assert.equal((await limited.request(publish, "POST", { revision: state.revision })).status, 403);
      assert.equal(
        (await approves.request("/api/admin/layout/save", "POST", { revision: state.revision, draft: authDraft }))
          .status,
        403
      );
      const review = await approves.request("/api/admin/layout/review?revision=" + state.revision);
      assert.equal(review.status, 200);
      assert.equal(review.payload.data.revision, state.revision);
      const authPublished = await approves.request(publish, "POST", {
        revision: state.revision,
        note: "Auth introduction"
      });
      assert.equal(authPublished.status, 200);
      state = authPublished.payload.data;
      assert.ok((await layout.asset("css")).includes(colorStyle));
      assert.equal((await layout.publicProject()).systemPages.login.enabled, true);
      assert.equal(
        (await limited.request("/api/admin/layout/save", "POST", { revision: state.revision - 1, draft: authDraft }))
          .status,
        409
      );
      const codeDraft = structuredClone(state.draft);
      Object.assign(codeDraft.systemPages.login, {
        mode: "full",
        enabled: true,
        html: '<main id="advanced-login">{{authForm}}</main>',
        css: "#advanced-login { max-width: 480px; margin: auto; }",
        js: "document.body.dataset.deepPreview = 'ran';"
      });
      assert.equal(
        (await limited.request("/api/admin/layout/save", "POST", { revision: state.revision, draft: codeDraft }))
          .status,
        403
      );
      assert.equal(
        (
          await limited.request("/api/admin/layout/preview", "POST", {
            draft: state.draft,
            slot: "system:login",
            runScripts: true
          })
        ).status,
        403
      );
      const codeSaved = await root.request("/api/admin/layout/save", "POST", {
        revision: state.revision,
        draft: codeDraft
      });
      assert.equal(codeSaved.status, 200);
      state = codeSaved.payload.data;
      assert.notEqual((await layout.publicProject()).systemPages.login.mode, "full");
      const scriptPreview = await root.request("/api/admin/layout/preview", "POST", {
        draft: codeDraft,
        slot: "system:login",
        theme: "dark",
        runScripts: true
      });
      assert.equal(scriptPreview.status, 200);
      const scriptResponse = await fetch(base + scriptPreview.payload.data.url, {
        headers: {
          cookie: Object.entries(root.jar)
            .map(([k, v]) => k + "=" + v)
            .join("; ")
        }
      });
      assert.match(scriptResponse.headers.get("content-security-policy"), /sandbox allow-scripts;/);
      assert.match(scriptResponse.headers.get("content-security-policy"), /connect-src 'none'/);
      assert.match(scriptResponse.headers.get("content-security-policy"), /form-action 'none'/);
      const scriptHtml = await scriptResponse.text();
      assert.match(scriptHtml, /advanced-login/);
      assert.match(scriptHtml, /<html[^>]+data-bs-theme="dark"/);
      assert.match(scriptHtml, /data-system-page-script/);
      assert.doesNotMatch(scriptHtml, /<script[^>]+src=/);
      const deepPublished = await root.request("/api/admin/layout/publish", "POST", {
        revision: state.revision,
        note: "Deep Auth"
      });
      assert.equal(deepPublished.status, 200);
      state = deepPublished.payload.data;
      const liveLogin = await (await fetch(base + "/auth/login")).text();
      assert.match(liveLogin, /advanced-login/);
      assert.match(liveLogin, /data-system-page-script/);
      assert.match(liveLogin, /kt_sign_in_form/);
      const invalid = structuredClone(codeDraft);
      invalid.systemPages.login.js = "const =";
      const invalidSave = await root.request("/api/admin/layout/save", "POST", {
        revision: state.revision,
        draft: invalid
      });
      assert.equal(invalidSave.status, 200);
      state = invalidSave.payload.data;
      assert.equal((await root.request("/api/admin/layout/publish", "POST", { revision: state.revision })).status, 400);
      assert.equal((await layout.publicProject()).systemPages.login.mode, "full");
      const restored = await root.request("/api/admin/layout/restore", "POST", {
        revision: state.revision,
        id: state.history[0].id
      });
      assert.equal(restored.status, 200);
      state = restored.payload.data;
      const restoredPublished = await root.request("/api/admin/layout/publish", "POST", {
        revision: state.revision,
        note: "Restore safe Auth"
      });
      assert.equal(restoredPublished.status, 200);
      state = restoredPublished.payload.data;
      assert.doesNotMatch(await (await fetch(base + "/auth/login")).text(), /advanced-login/);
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
      const readPage = async (route, lang) =>
        (await fetch(base + route, { headers: { cookie: "lang=" + lang } })).text();
      const legal = structuredClone(state.draft);
      legal.legalPages.about = { vi: "<p>Phiên bản Việt thử</p>", en: "" };
      const draftLegal = await limited.request("/api/admin/layout/save", "POST", {
        revision: state.revision,
        draft: legal
      });
      assert.equal(draftLegal.status, 200);
      state = draftLegal.payload.data;
      const legalPreview = await approves.request("/api/admin/layout/preview", "POST", {
        slot: "legal:about:en",
        draft: legal
      });
      assert.equal(legalPreview.status, 200);
      const fallback = await approves.request(legalPreview.payload.data.url);
      assert.match(fallback.payload, /<html lang="en">/);
      assert.match(fallback.payload, /What we do/);
      assert.doesNotMatch(fallback.payload, /Phiên bản Việt thử/);
      assert.doesNotMatch(await readPage("/about", "vi"), /Phiên bản Việt thử/);
      legal.legalPages.about.en = "<p>English revision sample</p>";
      const bilingualDraft = await limited.request("/api/admin/layout/save", "POST", {
        revision: state.revision,
        draft: legal
      });
      const bilingual = await approves.request(publish, "POST", { revision: bilingualDraft.payload.data.revision });
      assert.equal(bilingual.status, 200);
      assert.match(await readPage("/about", "vi"), /Phiên bản Việt thử/);
      assert.match(await readPage("/about", "en"), /English revision sample/);
      assert.equal(
        (await root.request("/api/admin/site-settings", "PUT", { contactEmail: "team@example.invalid?subject=inject" }))
          .status,
        400
      );
      assert.equal(
        (await root.request("/api/admin/site-settings", "PUT", { contactEmail: "public+help@example.invalid" })).status,
        200
      );
      const homepage = await readPage("/about", "en");
      assert.match(homepage, /mailto:public%2Bhelp@example\.invalid/);
      for (const route of ["/about", "/terms", "/privacy"]) assert.ok(homepage.includes('href="' + route + '"'));
      const restoredLegal = await root.request("/api/admin/layout/restore", "POST", {
        revision: bilingual.payload.data.revision,
        id: bilingual.payload.data.history[0].id
      });
      assert.equal(restoredLegal.status, 200);
      assert.match(await readPage("/about", "en"), /English revision sample/);
      assert.equal(
        (await approves.request(publish, "POST", { revision: restoredLegal.payload.data.revision })).status,
        200
      );
      assert.match(await readPage("/about", "en"), /What we do/);
      assert.doesNotMatch(await readPage("/about", "vi"), /Phiên bản Việt thử/);
      {
        // Render all blocks in one isolated project, including the same safe-mode path used by the writer.
        const scope = { window: {} };
        require("node:vm").runInNewContext(
          require("node:fs").readFileSync("admin-assets/js/studio-blocks.js", "utf8"),
          scope
        );
        const catalog = scope.window.StudioBlocks.catalog(key => key);
        const project = (await layout.get()).draft;
        const pieces = catalog.map(
          item => '<section title="sample-' + item.key + '">' + item.render({ tone: "primary" }) + "</section>"
        );
        project.homepage = { enabled: true, mode: "safe", html: pieces.join("") };
        const before = await layout.get();
        const saveBlocks = await limited.request("/api/admin/layout/save", "POST", {
          revision: before.revision,
          draft: project
        });
        assert.equal(saveBlocks.status, 200);
        const reread = await layout.get();
        assert.equal(reread.draft.homepage.mode, "safe");
        assert.equal(reread.draft.homepage.html, layout.cleanHtml(project.homepage.html));
        const sample = await root.request("/api/admin/layout/preview", "POST", {
          draft: reread.draft,
          slot: "homepage",
          theme: "light"
        });
        assert.equal(sample.status, 200);
        const rendered = await root.request(sample.payload.data.url);
        assert.equal(rendered.status, 200);
        assert.deepEqual((await layout.get()).published, before.published);
        const result = await approves.request(publish, "POST", { revision: reread.revision });
        assert.equal(result.status, 200);
        const live = await readPage("/", "en");
        for (const html of [rendered.payload, live]) {
          for (const item of catalog) assert.ok(html.includes("sample-" + item.key), item.key);
          for (const name of ["card-bordered", "g-4", "h-100", "bg-light-primary"])
            assert.ok(html.includes(name), name);
        }
      }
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
