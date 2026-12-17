const { deviceFetch } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const User = require("../../models/User");
const Config = require("../../models/Config");
const ApiKey = require("../../models/ApiKey");
const AuthSession = require("../../models/AuthSession");
const Outbox = require("../../models/EmailOutbox");
const auth = require("../../services/auth");
const layout = require("../../services/siteLayout");
const backup = require("../../services/backup");
const verification = require("../../services/backupVerification");
const outbox = require("../../services/emailOutbox");
const email = require("../../services/email");
const realtime = require("../../services/realtime");
const createApp = require("../../app");
const uri = process.env.MONGO_URI || "";
test(
  "core studio, delegated grants, scoped keys, email retries, setup recovery and verified backups",
  { skip: !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri) && "requires disposable app_ci MongoDB" },
  async t => {
    await mongoose.connect(uri, { dbName: "app_ci_studio" });
    await mongoose.connection.dropDatabase();
    await Promise.all([Config.init(), require("../../models/OperationLock").init()]);
    globalThis.configs = Object.freeze({ setup_completed: true, analytics_enabled: false });
    const password = "studio-owner-password";
    const owner = await User.create({
      name: "Owner",
      username: "studio_owner",
      email: "owner@example.invalid",
      passwordHash: await bcrypt.hash(password, 8),
      role: "admin",
      settings: { loginAlerts: false }
    });
    const viewer = await User.create({
      name: "Designer",
      username: "studio_viewer",
      email: "viewer@example.invalid",
      passwordHash: await bcrypt.hash(password, 8),
      role: "moderator",
      permissions: { login: true, admin: ["layout.read"] },
      settings: { loginAlerts: false }
    });
    const requestContext = { get: () => "Test", ip: "127.0.0.1" };
    const ownerSession = await auth.createSession(owner, requestContext),
      viewerSession = await auth.createSession(viewer, requestContext);
    ownerSession.sessionId = (await auth.verifySession(ownerSession.token)).sessionId;
    const server = createApp().listen(0, "127.0.0.1");
    realtime.init(server);
    const savedUrl = process.env.APP_URL,
      artifacts = [];
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      const csrfResponse = await fetch(base + "/api/system/csrf-token");
      const csrf = (await csrfResponse.json()).data.csrfToken;
      const guestHeaders = { "x-csrf-token": csrf, cookie: "csrf_token=" + encodeURIComponent(csrf) };
      const call = async (url, method = "GET", body, token = ownerSession.token, key = null) => {
        const response = await deviceFetch(base + url, {
          method,
          headers: {
            "content-type": "application/json",
            ...(key ? { "x-api-key": key } : token ? { authorization: "Bearer " + token } : guestHeaders)
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "manual"
        });
        return {
          status: response.status,
          json: response.headers.get("content-type")?.includes("json") ? await response.json() : null,
          response
        };
      };
      await t.test("standalone preflight detects database SMTP settings without disclosing them", async () => {
        const environment = {
          ...process.env,
          MONGO_URI: uri.replace(/\/app_ci$/, "/app_ci_studio"),
          JWT_SECRET: "7cd366cd51bfa3fc8d6722db471f56a0b6096c50221ecce263730b8f4e3665f6a"
        };
        delete environment.SMTP_HOST;
        const report = async () => {
          const { stdout } = await promisify(execFile)(
            process.execPath,
            [path.resolve(__dirname, "../../scripts/preflight.js"), "--json", "--env=/tmp/ismd5-test-unused-env"],
            { env: environment }
          );
          return JSON.parse(stdout);
        };
        assert.equal((await report()).checks.find(item => item.name === "smtp").status, "warn");
        const hostname = "smtp-private-fixture.example.invalid";
        try {
          await Config.create({ key: "smtp_host", value: hostname });
          const configured = await report();
          assert.equal(configured.checks.find(item => item.name === "smtp").status, "pass");
          assert.equal(JSON.stringify(configured).includes(hostname), false);
        } finally {
          await Config.deleteOne({ key: "smtp_host" });
        }
      });
      let state;
      await t.test(
        "drafts do not affect public code; CAS, publication, private previews and history work",
        async () => {
          state = (await call("/api/admin/layout")).json.data;
          const draft = {
            ...state.draft,
            homepage: {
              enabled: true,
              mode: "full",
              html: '<h1 class="own-class" onclick="window.demo=true">Studio published</h1><svg viewBox="0 0 1 1"></svg>'
            },
            design: { ...state.draft.design, tokens: { dark: { primary: "#a742c0" }, system: { spacing: "1.5rem" } } },
            css: "body { --studio-test: published; }",
            js: "window.studioTest = true;",
            navigation: [{ label: "Info", href: "/p/info", newTab: false }],
            pages: [
              {
                slug: "info",
                title: "Information",
                html: "<h1>Custom page</h1>",
                mode: "full",
                enabled: true,
                visibility: "public"
              },
              {
                slug: "private",
                title: "Private",
                html: "Private content",
                mode: "full",
                enabled: true,
                visibility: "authenticated"
              }
            ]
          };
          const saved = await call("/api/admin/layout/save", "POST", { revision: state.revision, draft });
          assert.equal(saved.status, 200);
          state = saved.json.data;
          assert.equal(state.draft.design.tokens.dark.primary, "#a742c0");
          assert.doesNotMatch(await (await fetch(base + "/custom/custom.css")).text(), /--studio-test|#a742c0/);
          assert.equal((await call("/api/admin/layout/save", "POST", { revision: 0, draft })).status, 409);
          const preview = await call("/api/admin/layout/preview", "POST", { draft });
          assert.equal(preview.status, 200);
          assert.equal((await call(preview.json.data.url)).status, 200);
          assert.equal((await call(preview.json.data.url, "GET", undefined, viewerSession.token)).status, 404);
          const published = await call("/api/admin/layout/publish", "POST", {
            revision: state.revision,
            note: "First publication"
          });
          assert.equal(published.status, 200);
          state = published.json.data;
          const css = await (await fetch(base + "/custom/custom.css")).text();
          assert.match(css, /--studio-test/);
          assert.ok(css.includes("#a742c0") && css.indexOf("#a742c0") < css.indexOf("--studio-test"));
          for (const path of ["/admin?tab=layout", "/auth/login"]) {
            const view = await call(path, "GET", undefined, path.startsWith("/admin") ? ownerSession.token : null);
            assert.equal(view.status, 200);
            assert.doesNotMatch(await view.response.text(), /\/custom\/custom\.css|#a742c0/);
          }
          assert.match(await (await fetch(base + "/")).text(), /own-class.*onclick="window.demo=true"/);
          assert.match(await (await fetch(base + "/p/info")).text(), /Custom page/);
          assert.equal((await call("/p/private", "GET", undefined, null)).status, 302);
          assert.equal((await call("/p/private")).status, 200);
          const version = state.history[0];
          assert.ok(version.actorName);
          const detail = await call("/api/admin/layout/history/" + version.id, "GET", undefined, viewerSession.token);
          assert.equal(detail.status, 200);
          assert.doesNotMatch(detail.json.data.layout.css, /--studio-test/);
          assert.equal((await call("/api/admin/layout/history/absent")).status, 404);
          assert.equal((await call("/api/admin/layout/review?revision=" + (state.revision - 1))).status, 409);
          const oldPreview = await call(
            "/api/admin/layout/preview",
            "POST",
            { historyId: version.id, slot: "all", renderMode: "metronic" },
            viewerSession.token
          );
          assert.equal(oldPreview.status, 200);
          assert.equal((await call(oldPreview.json.data.url, "GET", undefined, viewerSession.token)).status, 200);
          assert.equal(
            (
              await call(
                "/api/admin/layout/preview",
                "POST",
                { historyId: version.id, runScripts: true },
                viewerSession.token
              )
            ).status,
            400
          );
          assert.deepEqual((await layout.get()).draft, state.draft);
          assert.equal((await layout.get()).revision, state.revision);
          const restored = await call("/api/admin/layout/restore", "POST", {
            revision: state.revision,
            id: state.history[0].id
          });
          assert.equal(restored.status, 200);
          assert.match(
            await (await fetch(base + "/custom/custom.css")).text(),
            /--studio-test/,
            "history restore only changes the draft"
          );
        }
      );

      await t.test(
        "v1 export, selected conversion, read-only fallback and explicit HTML editing preserve the tree",
        async () => {
          const { tree } = require("../../admin-assets/js/studio-blocks");
          const load = async () => (await call("/api/admin/layout")).json.data;
          const save = async (state, draft = state.draft) =>
            call("/api/admin/layout/save", "POST", { revision: state.revision, draft });
          const start = await load();
          const before = structuredClone(start.published);
          const original =
            '<section data-id="arbitrary">{{pageTitle}} <img src="/uploads/site/studio/only-in-block-tree.png"></section>';
          start.draft.pages = ["manual", "unchanged"].map(slug => ({
            slug,
            title: slug,
            enabled: true,
            mode: "full",
            html: original
          }));
          assert.equal((await save(start)).status, 200);
          const old = (await call("/api/admin/layout/export")).json;
          assert.equal(old.format, "app-appearance-v1");
          assert.equal((await save(await load(), old.draft)).status, 200);
          const current = await load();
          assert.deepEqual(current.draft, old.draft);
          current.draft.pages[0].builder = tree.fromHtml(original, "manual");
          assert.equal((await save(current)).status, 200);
          const copy = (await call("/api/admin/layout/export")).json;
          assert.equal(copy.draft.pages[0].html, original);
          assert.deepEqual(copy.draft.pages[1], old.draft.pages[1]);
          const preview = await call("/api/admin/layout/preview", "POST", { draft: copy.draft });
          assert.equal(preview.status, 200);
          assert.equal((await save(await load(), preview.json.data.draft)).status, 200);
          const manual = await load();
          assert.deepEqual(manual.draft, copy.draft);
          manual.draft.pages[0].html = "manual";
          assert.equal((await save(manual)).status, 400);
          const previous = process.env.STUDIO_BLOCKS_READ_ONLY;
          try {
            process.env.STUDIO_BLOCKS_READ_ONLY = "1";
            const seen = await load();
            assert.equal(seen.blockWrites, false);
            assert.equal(seen.draft.pages[0].html, original);
            manual.draft.pages[0].builder.state = "archived";
            assert.equal((await save(manual)).status, 409);
          } finally {
            if (previous === undefined) delete process.env.STUDIO_BLOCKS_READ_ONLY;
            else process.env.STUDIO_BLOCKS_READ_ONLY = previous;
          }
          assert.equal((await save(manual)).status, 200);
          const result = await load();
          assert.equal(result.draft.pages[0].html, "manual");
          assert.equal(tree.render(result.draft.pages[0].builder), original);
          assert.ok(
            (await require("../../services/repairTools").referencedMedia()).has(
              "/uploads/site/studio/only-in-block-tree.png"
            )
          );
          const legacyWriter = structuredClone(result);
          delete legacyWriter.draft.pages[0].builder;
          assert.equal((await save(legacyWriter)).status, 400);
          assert.deepEqual((await load()).draft, result.draft);
          assert.deepEqual(result.published, before);
        }
      );

      await t.test(
        "Owner-only components stay pinned across draft updates, JSON export, detach and version rollback",
        async () => {
          const { tree, components } = require("../../admin-assets/js/studio-blocks");
          const url = "/api/admin/layout/components";
          const current = async () => (await call("/api/admin/layout")).json.data;
          const save = async state =>
            call("/api/admin/layout/save", "POST", { revision: state.revision, draft: state.draft });
          const before = await current(),
            live = structuredClone(before.published);
          const block = tree.node("html", "source", {
            html: '<img src="/uploads/site/studio/template-only.png" alt="Old" />'
          });
          assert.equal((await call(url, "POST", { name: "Card", block }, viewerSession.token)).status, 403);
          const created = await call(url, "POST", { name: "Card", block });
          assert.equal(created.status, 200);
          const first = created.json.data;
          assert.equal(first.version, 1);
          assert.ok(
            (await require("../../services/repairTools").referencedMedia()).has(
              "/uploads/site/studio/template-only.png"
            )
          );
          const path = url + "/" + first.id + "/1";
          assert.equal((await call(path, "GET", undefined, viewerSession.token)).status, 404);
          assert.deepEqual((await call(url, "GET", undefined, viewerSession.token)).json.data, []);
          const initial = await call(path);
          assert.equal(initial.status, 200);
          assert.deepEqual(initial.json.data.block, block);
          const rev = { id: first.id, version: 1, block: tree.node("text", "new", { text: "New {{pageTitle}}" }) };
          const version2 = await call(url, "POST", rev);
          assert.equal(version2.status, 200);
          assert.equal((await call(url, "POST", rev)).status, 409);
          const second = version2.json.data;
          assert.equal(second.version, 2);
          const pages = ["one", "two", "three"].map(slug => {
            const builder = tree.fromHtml("", slug);
            builder.roots = [components.instantiate(first, true)];
            return { slug, title: slug, mode: "safe", enabled: true, builder, html: tree.render(builder) };
          });
          before.draft.pages.push(...pages);
          assert.equal((await save(before)).status, 200);
          const state = await current();
          assert.deepEqual(components.affected(state.draft, first.id), ["one", "two", "three"]);
          delete state.draft.pages.at(-1).builder.roots[0].link;
          const affected = components.affected(state.draft, first.id);
          assert.deepEqual(affected, ["one", "two"]);
          const third = structuredClone(state.draft.pages.at(-1)),
            oldId = state.draft.pages.at(-2).builder.roots[0].id;
          const tampered = structuredClone(state);
          tampered.draft.pages.at(-2).builder.roots[0].props.html = "<p>Other</p>";
          tampered.draft.pages.at(-2).html = "<p>Other</p>";
          assert.equal((await save(tampered)).status, 400);
          state.draft.pages = components.update(state.draft, second);
          assert.deepEqual(state.draft.pages.at(-1), third);
          assert.equal(state.draft.pages.at(-2).builder.roots[0].id, oldId);
          assert.equal((await save(state)).status, 200);
          const saved = await current();
          assert.deepEqual(saved.published, live);
          assert.match(saved.draft.pages.at(-2).html, /New/);
          const exported = (await call("/api/admin/layout/export")).json;
          assert.equal(exported.format, "app-appearance-v1");
          assert.deepEqual(layout.normalize(exported.draft), saved.draft);
          assert.equal((await call(url, "POST", { id: first.id, version: 2, archive: true })).status, 409);
          saved.draft.pages = components.update(saved.draft, initial.json.data);
          assert.equal((await save(saved)).status, 200);
          const restored = await current();
          assert.equal(restored.draft.pages.at(-2).builder.roots[0].link.version, 1);
          assert.match(restored.draft.pages.at(-2).html, /template-only/);
          assert.deepEqual(restored.published, live);
          const standalone = await call(url, "POST", { name: "Unlinked", block });
          const record = standalone.json.data;
          assert.equal((await call(url, "POST", { id: record.id, version: 1, archive: true })).status, 200);
          assert.equal(
            (await call(url)).json.data.some(entry => entry.id === record.id),
            false
          );
          assert.equal((await call(url + "/" + record.id + "/1")).status, 200);
        }
      );

      await t.test(
        "Theme packages isolate draft copies, verify shared media and retain inactive snapshots",
        async () => {
          const themes = require("../../services/studioThemes"),
            storage = require("../../services/storage");
          const basePath = "/api/admin/layout/themes";
          const current = await layout.get(),
            key = crypto.randomUUID() + "-cover.png";
          const file = storage.filePath("site/studio", key),
            url = storage.url("site/studio", key);
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, Buffer.from("theme-media-fixture"), { flag: "wx" });
          try {
            const project = layout.normalize({
              ...layout.defaults(),
              css: "/*" + "x".repeat(400000) + "*/",
              homepage: { enabled: true, html: '<img src="' + url + '">' }
            });
            const legacy = { format: "app-appearance-v1", draft: project };
            const input = { pack: legacy, name: "Summer", description: "Local", cover: url };
            const check = await call(basePath + "/check", "POST", input);
            assert.equal(check.status, 200);
            assert.equal(check.json.data.assets.length, 1);
            assert.equal((await themes.list()).length, 0);
            assert.equal((await call(basePath + "/save", "POST", input, viewerSession.token)).status, 403);
            const saved = await call(basePath + "/save", "POST", input);
            assert.equal(saved.status, 200);
            const theme = saved.json.data,
              exported = (await call(basePath + "/" + theme.id + "/1")).json.data;
            assert.equal(exported.format, "studio-theme-v1");
            assert.equal(exported.assets[0].url, url);
            assert.deepEqual(exported.draft, project);
            assert.equal(
              (await call(basePath + "/save", "POST", { pack: { ...exported, format: "studio-theme-v9" } })).status,
              400
            );
            assert.equal((await call(basePath + "/save", "POST", { pack: { ...exported, assets: [] } })).status, 409);
            const copy = await call(basePath + "/clone", "POST", { id: theme.id, version: 1, name: "Winter" });
            assert.equal(copy.status, 200);
            const clone = copy.json.data;
            assert.notEqual(clone.id, theme.id);
            const change = {
              id: clone.id,
              version: 1,
              pack: { ...exported, name: "Winter", draft: { ...project, css: "h1{color:blue}" } }
            };
            assert.equal((await call(basePath + "/save", "POST", change)).status, 200);
            assert.equal((await call(basePath + "/save", "POST", change)).status, 409);
            assert.deepEqual((await themes.get(theme.id, 1)).draft, project);
            assert.deepEqual((await themes.get(clone.id, 1)).draft, project);
            assert.equal((await themes.get(clone.id, 2)).draft.css, "h1{color:blue}");
            assert.equal((await call(basePath + "/archive", "POST", { id: clone.id, version: 2 })).status, 200);
            assert.ok((await require("../../services/repairTools").referencedMedia()).has(url));
            assert.deepEqual((await layout.get()).published, current.published);
            assert.equal((await layout.get()).revision, current.revision);
            await fs.writeFile(file, "unexpected");
            assert.equal((await call(basePath + "/check", "POST", { pack: exported })).status, 409);
          } finally {
            await fs.unlink(file);
          }
          assert.equal(
            (
              await call(basePath + "/save", "POST", {
                pack: { format: "app-appearance-v1", draft: layout.defaults() },
                name: "Missing",
                cover: url
              })
            ).status,
            409
          );
        }
      );

      await t.test(
        "Theme preview, confirmation, concurrent activation and rollback keep shared drafts isolated",
        async () => {
          const themes = require("../../services/studioThemes"),
            initial = await layout.get();
          const create = async name =>
            themes.save(
              {
                name,
                pack: {
                  format: "app-appearance-v1",
                  draft: {
                    ...layout.defaults(),
                    header: { enabled: true, html: "<p>" + name + "</p>" },
                    css: "/*" + name + "*/",
                    js: "/*" + name + "*/"
                  }
                }
              },
              owner._id,
              true
            );
          const a = await create("Alpha"),
            b = await create("Beta");
          const body = (row, revision) => ({
            revision,
            theme: { id: row.id, version: row.version },
            confirmTheme: row.id + "." + row.version,
            note: row.name
          });
          const activate = (row, rev) => call("/api/admin/layout/publish", "POST", body(row, rev));
          assert.equal(
            (await call("/api/admin/layout/publish", "POST", { ...body(a, initial.revision), confirmTheme: "wrong" }))
              .status,
            400
          );
          const first = await activate(a, initial.revision);
          assert.equal(first.status, 200);
          const one = first.json.data;
          const preview = await call("/api/admin/layout/preview", "POST", {
            themeVersion: { id: b.id, version: 1 },
            theme: "dark",
            slot: "all",
            renderMode: "metronic"
          });
          assert.equal(preview.status, 200);
          assert.match(preview.json.data.draft.css, /Beta/);
          assert.equal((await layout.get()).published.header.html, "<p>Alpha</p>");
          const model = require("../../models/SiteLayout");
          const write = model.findOneAndUpdate;
          try {
            model.findOneAndUpdate = () => {
              throw new Error("fixture interruption");
            };
            await assert.rejects(layout.mutate(body(b, one.revision), owner._id, "publish"), /fixture interruption/);
          } finally {
            model.findOneAndUpdate = write;
          }
          assert.equal((await layout.get()).history.length, one.history.length);
          const attempts = await Promise.all([activate(b, one.revision), activate(b, one.revision)]);
          assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
          const second = await layout.get();
          assert.equal(second.activeTheme.id, b.id);
          assert.equal(second.publicationRevision, second.revision);
          assert.equal((await layout.published()).header, "<p>Beta</p>");
          for (const ext of ["css", "js"])
            assert.match(await (await fetch(base + "/custom/custom." + ext + "?v=" + second.revision)).text(), /Beta/);
          assert.deepEqual(second.draft, initial.draft);
          assert.equal((await activate(a, second.revision)).status, 200);
          assert.match(await layout.asset("css"), /Alpha/);
          assert.equal((await themes.get(b.id, 1)).draft.js, "/*Beta*/");
          assert.deepEqual((await layout.get()).draft, initial.draft);
        }
      );

      await t.test("Private workspaces keep an immutable merge base and revision-specific conversations", async () => {
        const svc = require("../../services/studioWorkspaces"),
          { tree } = require("../../admin-assets/js/studio-blocks");
        const shared = await layout.get();
        const alpha = await svc.create(owner._id, "Alpha", shared.revision);
        const beta = await svc.create(viewer._id, "Beta", shared.revision);
        await assert.rejects(svc.read(viewer._id, alpha.id), e => e.statusCode === 404);
        const draft = structuredClone(alpha.draft);
        draft.pages.push({
          slug: "campaign",
          title: "Campaign",
          html: "<p>Promo</p>",
          mode: "safe",
          enabled: true,
          builder: tree.fromHtml("<p>Promo</p>", "offer")
        });
        const next = await svc.save(owner._id, alpha.id, { revision: 1, draft }, true);
        await assert.rejects(svc.save(owner._id, alpha.id, { revision: 1, draft }, true), e => e.statusCode === 409);
        assert.deepEqual((await svc.read(viewer._id, beta.id)).draft, shared.draft);
        await svc.comment(owner._id, alpha.id, {
          revision: next.revision,
          page: "campaign",
          block: "offer",
          text: "Fix copy"
        });
        await assert.rejects(
          svc.comment(owner._id, alpha.id, {
            revision: next.revision,
            page: "campaign",
            block: "unknown",
            text: "Bad"
          }),
          e => e.statusCode === 400
        );
        await svc.propose(owner._id, alpha.id, next.revision);
        const proposed = await svc.read(viewer._id, alpha.id, 2);
        assert.deepEqual(proposed.base, shared.draft);
        assert.equal(proposed.comments[0].text, "Fix copy");
        const updated = await svc.save(
          owner._id,
          alpha.id,
          { revision: 2, draft: { ...draft, css: "/* private */" } },
          true
        );
        assert.equal(updated.comments.length, 0);
        assert.equal((await svc.read(viewer._id, alpha.id, 2)).comments.length, 1);
        await assert.rejects(svc.read(viewer._id, alpha.id, 3), e => e.statusCode === 404);
        await svc.presence(owner, "page:campaign", "alpha");
        assert.equal(
          (await svc.present(viewer._id)).some(row => row.slot === "page:campaign"),
          true
        );
        assert.equal((await svc.present(viewer._id, Date.now() + 90000)).length, 0);
        assert.deepEqual((await layout.get()).draft, shared.draft);
        assert.equal((await layout.get()).revision, shared.revision);
        const external = await layout.mutate(
          { revision: shared.revision, draft: { ...shared.draft, css: "/* shared change */" } },
          owner._id,
          "save"
        );
        assert.equal((await svc.read(owner._id, alpha.id)).baseRevision, shared.revision);
        assert.deepEqual(external.published, shared.published);
      });

      await t.test(
        "Frozen reviews separate editing and approval, reject stale decisions and revoked rights",
        async () => {
          const svc = require("../../services/studioReviews");
          const reviewer = await User.create({
            name: "Studio approver",
            username: "studio_approval",
            email: "review_only@example.invalid",
            role: "admin",
            passwordHash: owner.passwordHash || (await bcrypt.hash(password, 8))
          });
          const endpoint = "/api/admin/layout";
          let state = await layout.get();
          await svc.policy(owner._id, { revision: state.revision, scope: "site", enabled: true });
          state = await layout.get();
          const send = async () => svc.submit(owner._id, { revision: state.revision, reviewer: reviewer.username });
          await assert.rejects(
            svc.submit(owner._id, { revision: state.revision, reviewer: owner.username }),
            e => e.statusCode === 403
          );
          assert.equal((await call(endpoint + "/publish", "POST", { revision: state.revision })).status, 409);
          const first = await send();
          await assert.rejects(svc.decide(owner._id, first.id, "approved"), e => e.statusCode === 403);
          const votes = await Promise.allSettled(
            ["approved", "changes"].map(status => svc.decide(reviewer._id, first.id, status, "Check"))
          );
          assert.equal(votes.filter(v => v.status === "fulfilled").length, 1);
          const vote = await send();
          await svc.decide(reviewer._id, vote.id, "approved");
          const snapshot = await svc.detail(owner._id, vote.id);
          assert.deepEqual(snapshot.draft, state.draft);
          const old = state;
          state = await layout.mutate(
            { revision: state.revision, draft: { ...state.draft, css: "/* after approval */" } },
            owner._id,
            "save"
          );
          assert.equal(
            (await call(endpoint + "/publish", "POST", { revision: state.revision, reviewId: vote.id })).status,
            409
          );
          assert.deepEqual((await svc.detail(owner._id, vote.id)).draft, old.draft);
          const next = await send();
          await svc.decide(reviewer._id, next.id, "approved");
          await User.updateOne({ _id: reviewer._id }, { $set: { status: "disabled" } });
          const publish = () => call(endpoint + "/publish", "POST", { revision: state.revision, reviewId: next.id });
          assert.equal((await publish()).status, 403);
          await User.updateOne({ _id: reviewer._id }, { $set: { status: "active" } });
          assert.equal((await publish()).status, 200);
          assert.equal((await svc.detail(owner._id, next.id)).status, "published");
          state = await layout.get();
          const withdrawn = await send();
          await svc.decide(owner._id, withdrawn.id, "cancelled");
          await assert.rejects(svc.decide(reviewer._id, withdrawn.id, "approved"), e => e.statusCode === 409);
          const pending = await send();
          const notices = require("../../models/Notification"),
            marker = "studio.review." + pending.id + ".pending";
          await svc.retry(owner._id, pending.id);
          await svc.retry(owner._id, pending.id);
          assert.equal(await notices.countDocuments({ dedupeKey: marker }), 1);
          await svc.policy(owner._id, { revision: state.revision, scope: "site", enabled: false });
        }
      );

      await t.test(
        "Scheduled UTC publications enforce generations, cancellation, permission changes and exactly-once commit",
        async () => {
          const service = require("../../services/studioSchedules"),
            reviews = require("../../services/studioReviews"),
            Review = require("../../models/StudioReview");
          const reviewer = await User.findOne({ username: "studio_approval" });
          const submit = async () => {
            const state = await layout.get();
            const row = await reviews.submit(owner._id, { revision: state.revision, reviewer: reviewer.username });
            return reviews.decide(reviewer._id, row.id, "approved");
          };
          const input = (n, delta = 120000) => ({
            version: n,
            at: new Date(Date.now() + delta).toISOString(),
            zone: "Asia/Ho_Chi_Minh"
          });
          const due = async id => Review.updateOne({ _id: id }, { $set: { "schedule.at": new Date(Date.now() - 10) } });
          const row = await submit(),
            id = row.id,
            when = input(0);
          const request = await call("/api/admin/layout/schedules/" + id, "POST", when);
          assert.equal(request.status, 200);
          assert.equal(request.json.data.at, when.at);
          assert.equal(request.json.data.zone, "Asia/Ho_Chi_Minh");
          const scheduled = await require("../../models/CoreJob")
            .findOne({ dedupeKey: "studio.publish." + id + ".1" })
            .lean();
          assert.ok(Math.abs(scheduled.runAt.getTime() - Date.parse(when.at)) < 2500);
          await Review.updateOne({ _id: id }, { $unset: { "schedule.jobId": 1 } });
          await service.recover();
          assert.equal(
            await require("../../models/CoreJob").countDocuments({ dedupeKey: "studio.publish." + id + ".1" }),
            1
          );
          await service.set(owner._id, id, input(1, 240000));
          assert.equal((await service.run({ id, version: 1 })).skipped, true);
          await due(id);
          await service.cancel(owner._id, id, 2);
          assert.equal((await service.run({ id, version: 2 })).skipped, true);
          await service.set(owner._id, id, input(3));
          await due(id);
          const before = await layout.get();
          const results = await Promise.all([service.run({ id, version: 4 }), service.run({ id, version: 4 })]);
          assert.equal(results.filter(result => result.published).length, 1);
          assert.equal((await service.run({ id, version: 4 })).skipped, true);
          const after = await layout.get();
          assert.equal(after.revision, before.revision + 1);
          assert.equal(after.history.length, before.history.length + 1);
          assert.equal((await reviews.byId(id)).schedule.status, "published");
          const stale = await submit();
          await service.set(owner._id, stale.id, input(0));
          await due(stale.id);
          await layout.mutate(
            { revision: after.revision, draft: { ...after.draft, css: "/* changed after scheduling */" } },
            owner._id,
            "save"
          );
          assert.equal((await service.run({ id: stale.id, version: 1 })).blocked, true);
          const revoked = await submit();
          await service.set(owner._id, revoked.id, input(0));
          await due(revoked.id);
          await User.updateOne({ _id: reviewer._id }, { $set: { status: "disabled" } });
          try {
            assert.equal((await service.run({ id: revoked.id, version: 1 })).blocked, true);
          } finally {
            await User.updateOne({ _id: reviewer._id }, { $set: { status: "active" } });
          }
          assert.deepEqual((await layout.get()).published, after.published);
        }
      );
      await t.test("delegated read access cannot write layouts, change accounts or grant permissions", async () => {
        assert.equal((await call("/api/admin/layout", "GET", undefined, viewerSession.token)).status, 200);
        assert.equal(
          (await call("/api/admin/layout/save", "POST", { revision: 0, draft: layout.defaults() }, viewerSession.token))
            .status,
          403
        );
        assert.equal((await call("/api/admin/users", "GET", undefined, viewerSession.token)).status, 403);
        await User.updateOne({ _id: viewer._id }, { $set: { "permissions.admin": ["users.write"] } });
        assert.equal(
          (await call("/api/admin/users/" + viewer._id, "PATCH", { role: "admin" }, viewerSession.token)).status,
          403
        );
        assert.equal(
          (
            await call(
              "/api/admin/users/" + viewer._id,
              "PATCH",
              { permissions: { admin: ["system.write"] } },
              viewerSession.token
            )
          ).status,
          403
        );
      });
      await t.test("API keys enforce expiry, rotation, current privileges and account state", async () => {
        const created = await call(
          "/api/auth/api-keys",
          "POST",
          { name: "Test key", scopes: ["profile.read", "profile.write"], expiresAt: new Date(Date.now() + 86400000) },
          viewerSession.token
        );
        assert.equal(created.status, 201);
        const key = created.json.data;
        assert.equal(
          (await call("/api/core/v1/me", "GET", undefined, null, key.key)).json.data._id,
          String(viewer._id)
        );
        assert.equal((await call("/api/core/v1/health", "GET", undefined, null, key.key)).status, 403);
        assert.equal(
          (await call("/api/core/v1/me", "PATCH", { name: "API name", role: "admin" }, null, key.key)).status,
          200
        );
        assert.equal((await User.findById(viewer._id)).role, "moderator");
        const rotated = await call("/api/auth/api-keys/" + key.id + "/rotate", "POST", {}, viewerSession.token);
        assert.equal(rotated.status, 201);
        assert.equal((await call("/api/core/v1/me", "GET", undefined, null, key.key)).status, 401);
        assert.equal((await call("/api/core/v1/me", "GET", undefined, null, rotated.json.data.key)).status, 200);
        await ApiKey.updateOne({ _id: rotated.json.data.id }, { $set: { expiresAt: new Date(0) } });
        assert.equal((await call("/api/core/v1/me", "GET", undefined, null, rotated.json.data.key)).status, 401);
        const active = await auth.createApiKey(viewer._id);
        await User.updateOne({ _id: viewer._id }, { $set: { active: false } });
        assert.equal((await call("/api/core/v1/me", "GET", undefined, null, active.key)).status, 401);
        await User.updateOne({ _id: viewer._id }, { $set: { active: true } });
      });
      await t.test(
        "forgot password stays neutral and admins can inspect, send-now and delete outbox mail",
        async () => {
          assert.equal(
            (await call("/api/auth/password/forgot", "POST", { identifier: owner.email }, null)).status,
            200
          );
          assert.equal(
            (await call("/api/auth/password/forgot", "POST", { identifier: "missing@example.invalid" }, null)).status,
            200
          );
          const item = await Outbox.findOne({ kind: "reset" }).select("+payload");
          assert.ok(item);
          assert.match(item.payload, /^v1\./);
          assert.doesNotMatch(item.payload, /token=|owner@example/);
          const adminList = await call("/api/admin/outbox");
          assert.ok(adminList.json.data.every(entry => entry.payload === undefined));
          const detail = await call("/api/admin/outbox/" + item._id);
          assert.equal(detail.status, 200);
          assert.equal(detail.json.data.payload, undefined);
          assert.match(detail.json.data.message.text, /đặt lại mật khẩu/i);
          globalThis.configs = Object.freeze({
            ...globalThis.configs,
            smtp_host: "smtp.example.invalid",
            smtp_from: "test@example.invalid"
          });
          const send = email.send;
          try {
            email.send = async () => {
              const error = new Error("SMTP offline");
              error.code = "ECONNECTION";
              error.command = "CONN";
              error.syscall = "connect";
              throw error;
            };
            await outbox.tick();
            const pending = await Outbox.findById(item._id);
            assert.equal(pending.status, "pending");
            assert.equal(pending.attempts, 1);
            await assert.rejects(outbox.sendNow(item._id), /ECONNECTION.*SMTP offline/);
            const failed = await Outbox.findById(item._id);
            assert.equal(failed.status, "failed");
            assert.match(failed.lastError, /ECONNECTION.*SMTP offline/);

            let delivered;
            email.send = async message => {
              delivered = message;
              return {
                messageId: message.messageId,
                accepted: [message.to],
                rejected: [],
                response: "250 2.0.0 queued"
              };
            };
            const sentNow = await call("/api/admin/outbox/" + item._id + "/send-now", "POST", {});
            assert.equal(sentNow.status, 200);
            assert.equal(sentNow.json.data.item.status, "sent");
            assert.equal(sentNow.json.data.delivery.response, "250 2.0.0 queued");
            assert.match(delivered.messageId, /@example\.invalid>$/);
            const sent = await Outbox.findById(item._id).select("+payload");
            assert.equal(sent.payload, "");

            const removed = await call("/api/admin/outbox/" + item._id, "DELETE");
            assert.equal(removed.status, 200);
            assert.equal(removed.json.data.deleted, true);
            assert.equal(await Outbox.exists({ _id: item._id }), null);
          } finally {
            email.send = send;
          }
        }
      );
      await t.test("restore requires recent authentication and operation leases reject overlapping work", async () => {
        await require("../../services/adminDeviceTrust").revokeAll(owner._id);
        assert.equal((await call("/api/admin/backups/nonexistent/restore", "POST", {})).status, 403);
        assert.equal(
          (await call("/api/auth/admin-access/password", "POST", { currentPassword: password })).status,
          200
        );
        const locks = require("../../services/operationLock");
        let release;
        const held = locks.run("verify", () => new Promise(resolve => (release = resolve)));
        for (let tries = 0; !release && tries < 100; tries++) await new Promise(resolve => setTimeout(resolve, 5));
        assert.ok(release);
        await assert.rejects(
          locks.run("restore", async () => {}),
          error => error.statusCode === 409
        );
        release();
        await held;
      });
      await t.test("backups restore in a scratch database and full file restore preserves the lease", async () => {
        const file = path.join(__dirname, "../../public/uploads/site", "studio-test-" + crypto.randomUUID() + ".txt");
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, "Original file");
        try {
          const themeStore = require("../../services/studioThemes");
          const themeRows = await themeStore.list(),
            example = themeRows.find(row => row.name === "Summer");
          const snapshot = await backup.create({ pruneAfter: false });
          if (example) assert.ok(snapshot.database.collections.some(c => c.name === "studiothemes"));
          artifacts.push(snapshot.id);
          assert.equal((await backup.inspect(snapshot.id)).filesRestorable, true);
          assert.equal((await verification.verify(snapshot.id)).success, true);
          await fs.writeFile(file, "Changed");
          const restored = await backup.restore(snapshot.id, "RESTORE " + snapshot.id, { files: true });
          artifacts.push(restored.rollbackId);
          assert.equal(await fs.readFile(file, "utf8"), "Original file");
          if (example) {
            assert.deepEqual(await themeStore.list(), themeRows);
            assert.equal((await themeStore.get(example.id, 1)).draft.css.length, 400004);
          }
          assert.equal(await require("../../services/operationLock").active(), null);
          assert.equal(globalThis.configs.maintenance, true);
        } finally {
          await fs.rm(file, { force: true });
        }
      });
      await t.test("a manual backup cron excludes its own request and run when draining writers", async () => {
        ownerSession.token = (await auth.createSession(await User.findById(owner._id), requestContext)).token;
        const job = await require("../../models/CronJob").create({
          name: "Manual backup regression",
          task: "backup",
          enabled: false,
          schedule: { type: "interval", intervalMinutes: 1440, timezone: "UTC" }
        });
        const before = new Set((await backup.list()).map(item => item.id));
        const blocked = await call("/api/admin/cron/" + job._id + "/run", "POST", {});
        assert.equal(blocked.status, 409);
        assert.equal(blocked.json.messageKey, "recovery_center.dispatch_held");
        await require("../helpers/review-restored-queues.cjs")(owner);
        const result = await call("/api/admin/cron/" + job._id + "/run", "POST", {});
        assert.equal(result.status, 200);
        assert.equal(result.json.data.lastStatus, "success");
        artifacts.push(...(await backup.list()).filter(item => !before.has(item.id)).map(item => item.id));
      });
      await t.test("expired setup lease is recovered while an active lease prevents a second installer", async () => {
        await User.deleteMany({});
        await Config.deleteMany({});
        globalThis.configs = Object.freeze({});
        const setup = require("../../services/setup");
        await Config.create({
          key: "setup_install_lock",
          value: { owner: "old", expiresAt: new Date(Date.now() + 60000) },
          type: "object"
        });
        await assert.rejects(
          setup.complete({
            name: "New",
            username: "new_owner",
            email: "new@example.invalid",
            password: "new-install-password"
          }),
          error => error.statusCode === 409
        );
        await Config.updateOne({ key: "setup_install_lock" }, { $set: { "value.expiresAt": new Date(0) } });
        const result = await setup.complete({
          name: "New",
          username: "new_owner",
          email: "new@example.invalid",
          password: "new-install-password"
        });
        assert.ok(result.userId);
        assert.equal(await Config.exists({ key: "setup_install_lock" }), null);
      });
    } finally {
      for (const id of artifacts) await backup.remove(id);
      realtime.close();
      await outbox.stop();
      await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = savedUrl;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
