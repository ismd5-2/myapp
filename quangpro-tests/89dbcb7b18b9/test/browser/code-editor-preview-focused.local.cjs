"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
test(
  "Private preview Chromium with real Admin and simulated Docker host",
  { timeout: 600000 },
  async t => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:37309\/app_ci_code_editor\?directConnection=true|27017\/app_ci)$/
    );
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "editor-browser-"));
    process.env.CODE_EDITOR_ROOT = directory;
    process.env.RELEASE_SHA = "e".repeat(40);
    const createApp = require("../../app"),
      services = require("../../services"),
      User = require("../../models/User"),
      Config = require("../../models/Config"),
      cache = require("../../services/cache"),
      cluster = require("../../services/realtimeCluster"),
      limiter = require("../../middleware/rateLimit");
    const server = createApp().listen(0, "127.0.0.1");
    let browser,
      stage = "setup";
    try {
      await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_code_editor" });
      await mongoose.connection.dropDatabase();
      await new Promise(resolve => (server.listening ? resolve() : server.once("listening", resolve)));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      require("../../services/codeEditorTools").attach(services.realtime.io);
      const createUser = (name, role, grants) =>
        User.create({
          name,
          username: name.toLowerCase(),
          email: name.toLowerCase() + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
      const owner = await createUser("EditorOwner", "admin", []),
        outsider = await createUser("EditorOther", "admin", []),
        reader = await createUser("EditorReader", "user", ["system.read", "layout.read"]);
      const sessions = await Promise.all(
        [owner, outsider, reader].map(user =>
          services.auth.createSession(user, { get: () => "editor-test", ip: "127.0.0.1" })
        )
      );
      for (const session of sessions) await sessionCookies(base, session.token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      async function pageFor(index, lang = "en", mode = "light", width = 1280) {
        limiter.reset();
        const context = await browser.createBrowserContext(),
          page = modalEditorInteractions(await context.newPage());
        page.setDefaultTimeout(120000);
        page.setDefaultNavigationTimeout(120000);
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), mode);
        await page.setCookie(...(await sessionCookies(base, sessions[index].token)), {
          name: "lang",
          value: lang,
          url: base
        });
        page.on("pageerror", e => errors.push(stage + ": " + e.message));
        page.on("console", message => {
          if (
            message.type() === "error" &&
            /Content Security Policy|Refused to|Could not create web worker/.test(message.text())
          )
            errors.push(stage + ": " + message.text());
        });
        await page.goto(base + "/admin?tab=core&coreTab=codeEditor", { waitUntil: "domcontentloaded" });
        return { context, page };
      }
      async function api(page, action, body, method = "POST") {
        return page.evaluate(
          async (action, body, method) => {
            const token = document.cookie
              .split("; ")
              .find(s => s.startsWith("csrf_token="))
              ?.split("=")
              .slice(1)
              .join("=");
            const response = await fetch("/api/admin/code-editor" + action, {
              method,
              headers: { "Content-Type": "application/json", "X-CSRF-Token": token || "" },
              ...(method === "GET" ? {} : { body: JSON.stringify(body) })
            });
            return { status: response.status, json: await response.json() };
          },
          action,
          body,
          method
        );
      }
      async function apiPage(index) {
        const context = await browser.createBrowserContext(), page = await context.newPage();
        page.setDefaultTimeout(120000);
        page.setDefaultNavigationTimeout(120000);
        await page.setCookie(...(await sessionCookies(base, sessions[index].token)));
        await page.goto(base + "/api/system/csrf-token", { waitUntil: "domcontentloaded" });
        return { page, context };
      }
      const own = await apiPage(0);
      stage = "private preview controls, draft save, and ticket revocation";
      assert.deepEqual((await api(own.page, "/preview", null, "GET")).json.data, { enabled: false });
      const other = await apiPage(1);
      const updates = require("../../services/systemUpdates");
      const previousRun = updates.run;
      const previewOrigin = "https://editor-preview.example.test";
      const previewCalls = [];
      let previewPage;
      process.env.CODE_EDITOR_PREVIEW_ORIGIN = previewOrigin;
      updates.run = async (command, input) => {
        const match = /^editor-preview ([a-f0-9]{32}) (config|start|sync|stop)$/.exec(command);
        if (!match) return previousRun(command, input);
        const [, id, action] = match;
        const draft = JSON.parse(input);
        if (action === "config") return { enabled: draft.account === String(owner._id), origin: previewOrigin };
        previewCalls.push({ action, id, draft });
        if (action === "stop") return { id, status: "stopped" };
        return {
          id,
          status: "ready",
          sha: draft.baseSha,
          revision: draft.revision,
          address: "172.23.0.5",
          origin: previewOrigin,
          expiresAtUnix: Math.floor(Date.now() / 1000) + 1800
        };
      };
      try {
        previewPage = await pageFor(0, "vi", "dark", 390);
        const { page } = previewPage;
        const controls = action => '[data-editor-action="preview_' + action + '"]';
        const statusSelector = "[data-editor-preview-status]";
        const statusReady = previous =>
          page.waitForFunction(
            (selector, previous) => {
              const text = document.querySelector(selector)?.textContent || "";
              return text.startsWith(App.t("code_editor.preview_ready")) && (!previous || !text.endsWith(previous));
            },
            {},
            statusSelector,
            previous || null
          );
        const file = "public/css/browser-preview-fixture.css";
        const before = "body { color: red; }";
        const after = "body { color: blue; }";
        await fs.mkdir(path.join(directory, String(owner._id), path.dirname(file)), { recursive: true });
        assert.equal(
          (await api(page, "/upload", { path: file, base64: Buffer.from(before).toString("base64") })).status,
          200
        );
        const current = await api(page, "/file?path=" + file, null, "GET");
        await page.waitForSelector(controls("start"), { visible: true });
        await page.click(controls("start"));
        await statusReady();
        assert.equal((await api(other.page, "/preview", null, "GET")).json.data.enabled, false);
        assert.equal((await api(other.page, "/preview/ticket", {})).status, 409);
        assert.equal(
          (await api(page, "/save", { path: file, content: after, revision: current.json.data.revision })).status,
          200
        );
        await statusReady(previewCalls[0].draft.revision.slice(0, 12));
        assert.equal(previewCalls[1].action, "sync");
        assert.equal(previewCalls[1].id, previewCalls[0].id);
        assert.equal(
          previewCalls[1].draft.files.find(change => change.path === file).base64,
          Buffer.from(after).toString("base64")
        );
        assert.ok(
          (await page.$eval(statusSelector, element => element.textContent)).endsWith(
            previewCalls[1].draft.revision.slice(0, 12)
          )
        );

        const { json: issued } = await api(page, "/preview/ticket", {});
        assert.match(issued.data.ticket, /^[a-f0-9]{64}$/);
        const exchange = (kind, token) =>
          fetch("http://127.0.0.1:" + server.address().port + "/api/code-editor-preview-access", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, token })
          });
        const { grant } = await (await exchange("ticket", issued.data.ticket)).json();
        assert.equal((await exchange("ticket", issued.data.ticket)).status, 403);
        assert.equal((await exchange("grant", grant)).status, 200);
        const authSession = await require("../../models/AuthSession").findById(sessions[0].sessionId).lean();
        const device = require("../../models/AdminTrustedDevice");
        try {
          await device.updateOne({ _id: authSession.adminDevice }, { revokedAt: new Date() });
          assert.equal((await exchange("grant", grant)).status, 403);
        } finally {
          await device.updateOne({ _id: authSession.adminDevice }, { revokedAt: null });
        }
        await page.click(controls("stop"));
        await page.waitForSelector(controls("start"), { visible: true });
        assert.deepEqual(
          previewCalls.map(value => value.action),
          ["start", "sync", "stop"]
        );
        assert.equal((await exchange("grant", grant)).status, 403);
        assert.equal((await api(page, "/file?path=" + file, null, "GET")).json.data.content, after);
      } finally {
        await previewPage?.context.close();
        updates.run = previousRun;
        delete process.env.CODE_EDITOR_PREVIEW_ORIGIN;
      }

      await own.context.close();
      await other.context.close();
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error("Editor failed stage:", stage);
      if (browser)
        for (const page of await browser.pages())
          console.error(
            await page
              .evaluate(() => ({ url: location.href, text: document.body.innerText.slice(-3000) }))
              .catch(() => ({}))
          );
      throw error;
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
);
