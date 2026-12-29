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
  "Code editor real Admin/Monaco/API vi/en light/dark 320/390/1280 and ownership/security",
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
      require("../../services/codeEditor").rooms.attach(services.realtime.io);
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
      async function approveTestAdmins() {
        const approve = require("../helpers/admin-action");
        await approve(sessions[0].token);
        await approve(sessions[1].token);
      }
      await approveTestAdmins();
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      async function pageFor(index, lang = "en", mode = "light", width = 1280, hasTouch = false) {
        limiter.reset();
        const context = await browser.createBrowserContext(),
          page = modalEditorInteractions(await context.newPage());
        await page.setViewport({ width, height: 900, hasTouch });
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
      stage = "lazy directory, context menu, pins, recent files and trash";
      await require("../helpers/editor-tree")({ directory, owner: String(owner._id), pageFor, api });
      stage = "review a private named checkpoint, restore, undo and compare retained versions";
      await require("../helpers/editor-checkpoints")({ directory, owner: String(owner._id), pageFor, api });
      stage = "branch isolation, partial release selection, blame and Monaco merge hunks";
      await require("../helpers/editor-branches")({ directory, owner: String(owner._id), pageFor, api });
      stage = "syntax diagnostics for unopened files and stale version comparison";
      await require("../helpers/editor-problems")({ directory, owner: String(owner._id), pageFor, api });
      stage = "touch shortcuts, Vietnamese input, switching files and rotating while editing";
      await require("../helpers/editor-mobile")({ directory, owner: String(owner._id), pageFor, api });
      stage = "cross-file IntelliSense, definitions and reviewing semantic rename";
      await require("../helpers/editor-project")({ directory, owner: String(owner._id), pageFor, api });
      stage = "approved selection, isolated provider fixture and partial draft suggestions";
      await require("../helpers/editor-assistant")({ directory, owner: String(owner._id), pageFor, api });
      stage = "two private accounts, simultaneous editing, offline merge, snapshot and view-only membership";
      await require("../helpers/editor-room")({
        directory,
        owner: String(owner._id),
        other: String(outsider._id),
        pageFor,
        api
      });
      stage = "split editors share model, selection, undo, resize and keyboard navigation";
      await require("../helpers/editor-layout")({ directory, owner: String(owner._id), pageFor });
      stage = "private recovery across a disconnection, reload and a newer saved draft";
      await require("../helpers/editor-session")({ directory, owner: String(owner._id), pageFor, api });
      stage = "sync resolution with unsaved siblings and in-flight edits";
      await require("../helpers/editor-sync-tabs")({ directory, owner: String(owner._id), pageFor });
      stage = "case matching, range preview and replacement";
      await require("../helpers/editor-search")({ directory, owner: String(owner._id), pageFor });
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            stage = lang + "/" + mode + "/" + width;
            const { context, page } = await pageFor(0, lang, mode, width);
            await page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1, { timeout: 20000 });
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="new_file"]').disabled);
            assert.equal((await page.$('[data-admin-tab="core"].active')) !== null, true);
            assert.equal(await page.$("[data-admin-subtabs-container] #admin-subtab-codeEditor"), null);
            let pushRequests = 0;
            page.on("request", req => {
              if (req.url().endsWith("/code-editor/publish")) pushRequests++;
            });
            const folder = "folder-" + lang + "-" + mode + "-" + width;
            await api(page, "/create", { path: folder, directory: true });
            await api(page, "/create", { path: folder + "/addons", directory: true });
            await page.$eval('[data-editor-action="refresh"]', e => e.click());
            await page.waitForSelector('[data-editor-path="' + folder + '"]');
            await page.$eval('[data-editor-path="' + folder + '"]', e => e.click());
            await page.waitForSelector('[data-editor-path="' + folder + '/addons"]');
            await page.$eval('[data-editor-path="' + folder + '/addons"]', e => e.click());
            await page.waitForSelector('[data-editor-directory="' + folder + '/addons"]');
            await page.$eval('[data-editor-directory="' + folder + '"]', e => e.click());
            await page.waitForSelector('[data-editor-path="' + folder + '/addons"]');
            await page.$eval('[data-editor-directory=""]', e => e.click());
            await page.waitForSelector('[data-editor-path="' + folder + '"]');
            const filename = "sample-" + lang + "-" + mode + "-" + width + ".js";
            assert.equal(
              (
                await api(page, "/upload", {
                  path: filename,
                  base64: Buffer.from("const value = 1;\n").toString("base64")
                })
              ).status,
              200
            );
            assert.equal(
              (
                await api(page, "/upload", {
                  path: "view-" + width + "-" + lang + "-" + mode + ".ejs",
                  base64: Buffer.from("<h1><%= title %></h1>").toString("base64")
                })
              ).status,
              200
            );
            await page.$eval('[data-editor-action="refresh"]', e => e.click());
            await page.waitForSelector('[data-editor-path="' + filename + '"]');
            const menuToggle = '[data-editor-path="' + filename + '"] + .dropdown > .dropdown-toggle';
            await page.click(menuToggle);
            await page.waitForFunction(() => document.querySelector(".dropdown-menu.show[data-popper-placement]"));
            await page.evaluate(
              () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            );
            const visibleActions = await page.evaluate(filename => {
              const menu = document
                .querySelector('[data-editor-path="' + filename + '"]')
                .parentElement.querySelector(".dropdown-menu");
              return [...menu.querySelectorAll(".dropdown-item")].every(item => {
                const r = item.getBoundingClientRect();
                return item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
              });
            }, filename);
            if (!visibleActions)
              console.error(
                "File action visibility",
                await page.evaluate(filename => {
                  const menu = document
                    .querySelector('[data-editor-path="' + filename + '"]')
                    .parentElement.querySelector(".dropdown-menu");
                  return [...menu.querySelectorAll(".dropdown-item")].map(item => {
                    const r = item.getBoundingClientRect();
                    return {
                      label: item.textContent,
                      rect: r.toJSON(),
                      covering: document
                        .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                        ?.outerHTML.slice(0, 300)
                    };
                  });
                }, filename)
              );
            assert.equal(visibleActions, true, stage + " file actions are not clipped");
            await page.click(menuToggle);
            await page.$eval('[data-editor-path="' + filename + '"]', e => e.click());
            await page.waitForFunction(
              filename => window.monaco?.editor.getModels().some(m => m.uri.path.endsWith(filename)),
              {},
              filename
            );
            assert.equal(
              await page.evaluate(filename => {
                const tab = document.querySelector('[data-editor-file-tabs] [aria-selected="true"]');
                const current = document.querySelector('[data-editor-path][aria-current="true"]');
                const model = monaco.editor.getModels().find(m => m.uri.path.endsWith(filename));
                model.setValue("const value = ;");
                return (
                  current?.dataset.editorPath === filename &&
                  tab?.isConnected &&
                  tab.title === filename &&
                  tab.textContent.endsWith(" •") &&
                  document.querySelector(".editor-empty").hidden &&
                  document.querySelector(".editor-status").classList.contains("is-modified")
                );
              }, filename),
              true,
              stage + " typing preserves the active tab and marks the draft"
            );
            await page.$eval('[data-editor-action="check"]', e => e.click());
            await page.waitForFunction(
              filename =>
                monaco.editor.getModelMarkers({ owner: "server" }).some(m => m.resource.path.endsWith(filename)),
              {},
              filename
            );
            await page.evaluate(
              filename =>
                monaco.editor
                  .getModels()
                  .find(m => m.uri.path.endsWith(filename))
                  .setValue("const value=2"),
              filename
            );
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="format"]').disabled);
            await page.$eval('[data-editor-action="format"]', e => e.click());
            await page.waitForFunction(
              filename =>
                monaco.editor
                  .getModels()
                  .find(m => m.uri.path.endsWith(filename))
                  .getValue()
                  .includes("const value = 2;"),
              {},
              filename
            );
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="save"]').disabled);
            await page.$eval('[data-editor-action="save"]', e => e.click());
            await page.waitForFunction(
              () =>
                !document.querySelector('[data-editor-action="save"]').disabled &&
                !document.querySelector('[role="tablist"] .nav-link.active')?.textContent.endsWith(" •")
            );
            const saved = await api(page, "/file?path=" + filename, null, "GET");
            assert.equal(await page.$(".editor-status.is-modified"), null, stage + " saved draft indicator");
            assert.equal(saved.json.data.content, "const value = 2;\n");
            assert.equal(pushRequests, 0, "Save never pushes GitHub");
            assert.equal(await page.$("[data-editor-auto-publish]"), null);
            if (lang === "vi" && mode === "dark" && width === 390) {
              const firstFile = "workbench-first.js",
                otherFile = "workbench-second.js";
              const first = await api(page, "/upload", {
                path: firstFile,
                base64: Buffer.from("const first = 1;").toString("base64")
              });
              assert.equal(first.status, 200);
              const upload = await api(page, "/upload", {
                path: otherFile,
                base64: Buffer.from("const other = 1;").toString("base64")
              });
              assert.equal(upload.status, 200);
              const search = await page.waitForSelector("[data-editor-file-search]");
              await search.type(firstFile);
              await search.press("Enter");
              await page.waitForSelector('[data-editor-search-result="' + firstFile + '"]');
              await page.$eval('[data-editor-search-result="' + firstFile + '"]', e => e.click());
              await page.waitForFunction(
                file => monaco.editor.getEditors()[0].getModel()?.uri.path === "/" + file,
                {},
                firstFile
              );
              await page.waitForSelector('[data-editor-action="search"]:enabled');
              await search.evaluate((field, filename) => {
                field.value = filename;
                field.form.requestSubmit();
              }, otherFile);
              await page.waitForSelector('[data-editor-search-result="' + otherFile + '"]');
              await page.$eval('[data-editor-search-result="' + otherFile + '"]', e => e.click());
              await page.waitForFunction(
                file => monaco.editor.getEditors()[0].getModel()?.uri.path === "/" + file,
                {},
                otherFile
              );
              await page.evaluate(
                (firstFile, otherFile) => {
                  const models = monaco.editor.getModels();
                  models.find(model => model.uri.path === "/" + firstFile).setValue("const first = 3;");
                  models.find(model => model.uri.path === "/" + otherFile).setValue("const other = 2;");
                },
                firstFile,
                otherFile
              );
              await page.$eval('[data-editor-action="compare_saved"]', e => e.click());
              await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
              assert.deepEqual(
                await page.evaluate(() => {
                  const { original, modified } = monaco.editor.getDiffEditors()[0].getModel();
                  return [original.getValue(), modified.getValue()];
                }),
                ["const other = 1;", "const other = 2;"]
              );
              await page.$eval("[data-editor-diff-close]", e => e.click());
              await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 0);
              await page.waitForSelector('[data-editor-action="save_all"]:enabled');
              await page.$eval('[data-editor-action="save_all"]', e => e.click());
              await page.waitForFunction(
                () => !document.querySelector("[data-editor-file-tabs]").textContent.includes(" •")
              );
              assert.equal(
                (await api(page, "/file?path=" + firstFile, null, "GET")).json.data.content,
                "const first = 3;"
              );
              assert.equal(
                (await api(page, "/file?path=" + otherFile, null, "GET")).json.data.content,
                "const other = 2;"
              );
              for (const file of [firstFile, otherFile]) {
                await page.$$eval(
                  "[data-editor-file-tabs] [role=tab]",
                  (tabs, file) => {
                    tabs
                      .find(tab => tab.title === file)
                      .parentElement.querySelector("button")
                      .click();
                  },
                  file
                );
                await page.waitForFunction(
                  file =>
                    ![...document.querySelectorAll("[data-editor-file-tabs] [role=tab]")].some(
                      tab => tab.title === file
                    ),
                  {},
                  file
                );
              }
              assert.equal(pushRequests, 0);
            }
            const toolRequests = [];
            let toolSequence = 1,
              legacyMode = false;
            const fixtureState = () => ({
              id: "d".repeat(24),
              status: "running",
              ok: true,
              sequence: toolSequence,
              output: "fixture terminal output\n",
              outputEnd: legacyMode ? undefined : "fixture terminal output\n".length,
              debug: {
                status: "paused",
                frames: [{ id: "frame", name: "work", path: filename, line: 1 }],
                variables: [{ name: "value", value: "40" }],
                evaluation: "42"
              }
            });
            await page.setRequestInterception(true);
            const interceptTools = req => {
              const url = new URL(req.url());
              if (url.pathname.endsWith("/code-editor/tools")) {
                if (req.method() === "POST") toolRequests.push(JSON.parse(req.postData()));
                toolSequence++;
                return req.respond({
                  status: 200,
                  contentType: "application/json",
                  body: JSON.stringify({ success: true, data: fixtureState() })
                });
              }
              if (url.pathname.endsWith("/code-editor/git/history"))
                return req.respond({
                  status: 200,
                  contentType: "application/json",
                  body: JSON.stringify({
                    success: true,
                    data: {
                      commits: [{ sha: "f".repeat(40), date: "2026-10-27", subject: "<script>history</script>" }]
                    }
                  })
                });
              return req.continue();
            };
            page.on("request", interceptTools);
            await page.$eval("#editor-tools-tab-git", e => e.click());
            await page.waitForSelector('[data-editor-tool="git_diff"]');
            await page.$eval('[data-editor-tool="git_diff"]', e => e.click());
            await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
            assert.equal(await page.$eval("[data-editor-diff]", e => e.hidden), false);
            await page.$eval('[data-editor-tool="git_history"]', e => e.click());
            await page.waitForFunction(() =>
              document.querySelector("[data-editor-tools]").textContent.includes("<script>history</script>")
            );
            await page.evaluate(() => {
              window.__ttyPackets = [];
              window.__originalSocketTimeout = App.socket.timeout;
              App.socket.timeout = () => ({
                emit(event, payload, ack) {
                  if (event === "code-editor:terminal-input") window.__ttyPackets.push(payload);
                  ack(null, { accepted: true });
                }
              });
            });
            await page.$eval("#editor-tools-tab-terminal", e => e.click());
            await page.waitForFunction(() =>
              document.querySelector("[data-editor-terminal-output]").textContent.includes("fixture terminal output")
            );
            await page.waitForSelector("[data-editor-tty] .xterm-helper-textarea");
            await page.$eval("[data-editor-tty]", element => element.scrollIntoView({ block: "center" }));
            await page.waitForFunction(() =>
              [...document.querySelectorAll("[data-editor-tty] .xterm-rows > div")]
                .map(row => row.textContent.trimEnd())
                .join("")
                .includes("fixture terminal output")
            );
            await page.$eval("[data-editor-tty] .xterm-helper-textarea", e => e.focus());
            await page.keyboard.type("ls");
            await page.keyboard.press("ArrowLeft");
            await page.keyboard.down("Control");
            await page.keyboard.press("c");
            await page.keyboard.up("Control");
            await page.waitForFunction(() => {
              const sent = window.__ttyPackets
                .filter(p => p.action === "input")
                .map(p => p.text)
                .join("");
              return sent.includes("ls") && sent.includes("\u001b[D") && sent.includes("\u0003");
            });
            assert.equal(
              await page.evaluate(() =>
                window.__ttyPackets
                  .filter(p => p.action === "input")
                  .map(p => p.text)
                  .join("")
                  .includes("\u001b[D")
              ),
              true
            );
            assert.equal(
              await page.evaluate(() =>
                window.__ttyPackets
                  .filter(p => p.action === "input")
                  .map(p => p.text)
                  .join("")
                  .includes("\u0003")
              ),
              true
            );
            if (width === 390 && lang === "vi" && mode === "light") {
              legacyMode = true;
              await page.$eval('[data-editor-tool="tools_refresh"]', e => e.click());
              await page.waitForFunction(
                () =>
                  document.querySelector("[data-editor-tty]").hidden &&
                  !document.querySelector("[data-editor-terminal-output]").hidden
              );
              await page.waitForFunction(() => !document.querySelector('[data-editor-action="save"]').disabled);
              legacyMode = false;
              await page.$eval('[data-editor-tool="tools_refresh"]', e => e.click());
              await page.waitForFunction(() => !document.querySelector("[data-editor-tty]").hidden);
            }
            const beforeTouch = await page.evaluate(() => window.__ttyPackets.length);
            await page.$eval('[data-editor-tty-key="terminal_key_ctrlc"]', e => e.click());
            await page.waitForFunction(
              index => window.__ttyPackets.slice(index).some(p => p.action === "input" && p.text.includes("\u0003")),
              {},
              beforeTouch
            );
            const beforeCtrl = await page.evaluate(() => window.__ttyPackets.length);
            await page.$eval('[data-editor-tty-key="terminal_key_ctrl"]', e => e.click());
            assert.equal(
              await page.$eval('[data-editor-tty-key="terminal_key_ctrl"]', e => e.getAttribute("aria-pressed")),
              "true"
            );
            await page.keyboard.type("o");
            await page.waitForFunction(
              index => window.__ttyPackets.slice(index).some(p => p.action === "input" && p.text.includes("\u000f")),
              {},
              beforeCtrl
            );
            assert.equal(
              await page.$eval('[data-editor-tty-key="terminal_key_ctrl"]', e => e.getAttribute("aria-pressed")),
              "false"
            );
            await page.$eval("[data-editor-terminal-input]", e => (e.value = "node example.js"));
            await page.$eval('[data-editor-tool="terminal_send"]', e => e.click());
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="save"]').disabled);
            assert.ok(toolRequests.some(req => req.action === "input" && req.text === "node example.js\n"));
            await page.$eval("#editor-tools-tab-debugger", e => e.click());
            await page.waitForFunction(() =>
              document.querySelector("[data-editor-variables]").textContent.includes("value = 40")
            );
            await page.$eval("[data-editor-expression]", e => (e.value = "value + 2"));
            await page.$eval('[data-editor-tool="debug_evaluate"]', e => e.click());
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="save"]').disabled);
            assert.ok(
              toolRequests.some(
                req => req.action === "debug" && req.command === "evaluate" && req.expression === "value + 2"
              )
            );
            assert.equal(await page.$eval("[data-editor-evaluation]", e => e.textContent), "42");
            // Release readonly diff models before the original file-editor model lifecycle assertions.
            await page.evaluate(() => {
              for (const diff of monaco.editor.getDiffEditors()) {
                const models = diff.getModel();
                diff.dispose();
                models.original.dispose();
                models.modified.dispose();
              }
            });
            await page.evaluate(() => {
              App.socket.timeout = window.__originalSocketTimeout;
            });
            page.off("request", interceptTools);
            await page.setRequestInterception(false);
            const ejsName = "view-" + width + "-" + lang + "-" + mode + ".ejs";
            await page.$eval('[data-editor-path="' + ejsName + '"]', e => e.click());
            await page.waitForFunction(
              name => monaco.editor.getModels().some(m => m.uri.path.endsWith(name) && m.getLanguageId() === "ejs"),
              {},
              ejsName
            );
            assert.equal(
              await page.evaluate(() =>
                monaco.editor
                  .tokenize("<p><%= title %></p>", "ejs")[0]
                  .some(token => token.type.includes("delimiter.ejs"))
              ),
              true
            );
            await page.waitForFunction(
              () => document.querySelectorAll('[data-editor-file-tabs] [role="tab"]').length === 2
            );
            await page.evaluate(
              filename =>
                [...document.querySelectorAll('[data-editor-file-tabs] [role="tab"]')]
                  .find(e => e.title === filename)
                  .click(),
              filename
            );
            await page.$eval('[data-editor-action="history"]', e => e.click());
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="history"]').disabled);
            assert.equal((await api(page, "/history?path=" + filename, null, "GET")).json.data.length, 1);
            // An external save must reject a stale UI revision and preserve local edits.
            const newer = await api(page, "/save", {
              path: filename,
              content: "const remote = 3;\n",
              revision: saved.json.data.revision
            });
            assert.equal(newer.status, 200);
            await page.evaluate(
              filename =>
                monaco.editor
                  .getModels()
                  .find(m => m.uri.path.endsWith(filename))
                  .setValue("const local = 4;\n"),
              filename
            );
            await page.$eval('[data-editor-action="save"]', e => e.click());
            await page.waitForFunction(() => !document.querySelector('[data-editor-action="save"]').disabled);
            assert.equal(
              (await api(page, "/file?path=" + filename, null, "GET")).json.data.content,
              "const remote = 3;\n"
            );
            assert.equal(
              await page.evaluate(
                filename =>
                  monaco.editor
                    .getModels()
                    .find(m => m.uri.path.endsWith(filename))
                    .getValue(),
                filename
              ),
              "const local = 4;\n"
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              stage + " document overflow"
            );
            assert.equal(
              await page.evaluate(() =>
                /code_editor\.[a-z_]+/.test(document.querySelector("[data-code-editor]").innerText)
              ),
              false,
              stage + " untranslated keys"
            );
            if (width === 390 && lang === "vi")
              await page.screenshot({ path: "/tmp/code-editor-" + mode + "-390.png", fullPage: true });
            // Same document module departure disposes models, then remount loads a fresh editor.
            await page.evaluate(() => {
              App.confirm = async () => true;
              const help = [...document.querySelectorAll("[data-admin-panel] button")].find(
                button => button.textContent.trim() === App.t("core_help.open")
              );
              if (!help) throw new Error("Contextual guide button is missing");
              help.click();
            });
            await page.waitForFunction(() => !document.querySelector("[data-code-editor]"));
            assert.equal(await page.evaluate(() => monaco.editor.getModels().length), 0);
            await context.close();
          }
      // The locale/theme/viewport matrix can consume the recent-action window on slow runners.
      await approveTestAdmins();
      stage = "actual terminal socket auth and session";
      {
        const editorService = require("../../services/codeEditor");
        const updateService = require("../../services/systemUpdates");
        const toolService = require("../../services/codeEditorTools");
        const AuthSession = require("../../models/AuthSession");
        const ownerId = String(owner._id),
          runtimeId = "d".repeat(24),
          received = [];
        const originalRun = updateService.run;
        await editorService.toolState(ownerId, { id: runtimeId, hashes: {} });
        updateService.run = async (command, input) => {
          if (command === "editor-tools " + runtimeId + " input") {
            received.push(JSON.parse(input).text);
            await new Promise(resolve => setTimeout(resolve, 300));
            return { ok: true };
          }
          if (command === "editor-tools " + runtimeId + " state")
            return { ok: true, output: "", outputEnd: 0, sequence: 1 };
          throw Error("unexpected fixture command");
        };
        const testOwner = await pageFor(0);
        const testReader = await pageFor(2);
        let terminalDevice;
        try {
          await testOwner.page.waitForFunction(() => App.socket?.connected);
          await testReader.page.waitForFunction(() => App.socket?.connected);
          const emitInput = page =>
            page.evaluate(
              () =>
                new Promise(resolve =>
                  App.socket
                    .timeout(10000)
                    .emit("code-editor:terminal-input", { action: "input", text: "echo socket\n" }, (error, value) =>
                      resolve(error ? { error: "timeout" } : value)
                    )
                )
            );
          await testOwner.page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1);
          await testOwner.page.waitForNetworkIdle({ idleTime: 300 });
          const firstTerminal = await emitInput(testOwner.page);
          assert.equal(firstTerminal.accepted, true, JSON.stringify(firstTerminal));
          assert.deepEqual(received, ["echo socket\n"]);
          const concurrent = await testOwner.page.evaluate(() =>
            Promise.all(
              ["first", "second"].map(
                text =>
                  new Promise(resolve =>
                    App.socket
                      .timeout(10000)
                      .emit("code-editor:terminal-input", { action: "input", text }, (error, value) =>
                        resolve(error ? { error: "timeout" } : value)
                      )
                  )
              )
            )
          );
          assert.equal(concurrent.filter(value => value.accepted).length, 1);
          assert.equal(concurrent.filter(value => value.error === "busy").length, 1);
          assert.equal(received.length, 2);
          assert.equal((await emitInput(testReader.page)).error, "forbidden");
          const session = await AuthSession.findOne({ user: owner._id }).lean();
          terminalDevice = session.adminDevice;
          await require("../../models/AdminTrustedDevice").updateOne(
            { _id: terminalDevice },
            { $set: { revokedAt: new Date() } }
          );
          assert.equal((await emitInput(testOwner.page)).error, "reauthentication_required");
          assert.equal(received.length, 2, "stale authentication never reaches host");
        } finally {
          if (terminalDevice)
            await require("../../models/AdminTrustedDevice").updateOne(
              { _id: terminalDevice },
              { $set: { revokedAt: null } }
            );
          toolService.unwatch(ownerId);
          updateService.run = originalRun;
          await editorService.toolState(ownerId, {});
          await testOwner.context.close();
          await testReader.context.close();
        }
      }
      stage = "permission/owner/CSRF/recent-auth";
      const own = await pageFor(0);
      await own.page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1);
      await own.page.waitForSelector("[data-editor-host]", { visible: true });
      // Real prompts and Dropzone selection exercise the first-version management flow.
      async function promptAction(key, value) {
        await own.page.$eval('[data-editor-action="' + key + '"]', e => e.click());
        await own.page.waitForSelector(".swal2-input", { visible: true });
        await own.page.$eval(
          ".swal2-input",
          (e, value) => {
            e.value = value;
            e.dispatchEvent(new Event("input", { bubbles: true }));
          },
          value
        );
        await own.page.$eval(".swal2-confirm", e => e.click());
        await own.page.waitForFunction(
          key => !document.querySelector('[data-editor-action="' + key + '"]').disabled,
          {},
          key
        );
      }
      await promptAction("new_folder", "created-folder");
      await own.page.waitForSelector('[data-editor-path="created-folder"]');
      await promptAction("new_file", "created #?.js");
      await own.page.waitForFunction(() => monaco.editor.getModels().some(m => m.uri.path.endsWith("created #?.js")));
      const uploadPath = path.join(directory, "upload-ui.css");
      await fs.writeFile(uploadPath, "body { color: red; }");
      const uploadInput = await own.page.$("#code-editor-upload");
      await uploadInput.uploadFile(uploadPath);
      await own.page.waitForFunction(
        () => App.media && document.querySelector("#code-editor-upload").files.length === 1
      );
      await own.page.$eval('[data-editor-action="upload"]', e => e.click());
      await own.page.waitForSelector('[data-editor-path="upload-ui.css"]');
      assert.equal(
        (await api(own.page, "/file?path=upload-ui.css", null, "GET")).json.data.content,
        "body { color: red; }"
      );
      const zip = new (require("yazl").ZipFile)(),
        chunks = [];
      const zipResult = new Promise(resolve => {
        zip.outputStream.on("data", c => chunks.push(c));
        zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
      });
      zip.addBuffer(Buffer.from("<?php echo 1;"), "nested/test.php");
      zip.end();
      const zipBytes = await zipResult;
      const zipPath = path.join(directory, "ui.zip");
      await fs.writeFile(zipPath, zipBytes);
      await uploadInput.uploadFile(zipPath);
      await own.page.$eval('[data-editor-action="upload"]', e => e.click());
      await own.page.waitForSelector('[data-editor-path="ui.zip"]');
      await own.page.evaluate(() =>
        [...document.querySelector('[data-editor-path="ui.zip"]').parentElement.querySelectorAll(".dropdown-item")]
          .find(e => e.textContent === "Extract ZIP")
          .click()
      );
      await own.page.waitForSelector(".swal2-input", { visible: true });
      await own.page.$eval(".swal2-confirm", e => e.click());
      await own.page.waitForSelector('[data-editor-path="ui"]');
      assert.equal(
        (await api(own.page, "/file?path=ui/nested/test.php", null, "GET")).json.data.content,
        "<?php echo 1;"
      );
      stage = "Apply source with required tests and Docker logs";
      const applied = [],
        pushed = [],
        logOffsets = [];
      const testedReceipt = { id: "b".repeat(24), mode: "apply", liveProgress: true };
      const buildFailedReceipt = {
        id: "c".repeat(24),
        mode: "apply",
        liveProgress: true,
        status: "failed",
        step: "build",
        tests: "passed",
        exitStatus: 23,
        logs: { build: { lines: ["Docker build started", "Docker build failed"] } }
      };
      await own.page.setRequestInterception(true);
      const interceptPublication = req => {
        if (req.url().endsWith("/code-editor/changes"))
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data: {
                revision: "a".repeat(64),
                files: [
                  { path: "server.js", action: "modified" },
                  { path: "second.css", action: "added" }
                ]
              }
            })
          });
        if (req.url().endsWith("/code-editor/publication/target")) {
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ success: true, data: { repository: "sample-team/widget", branch: "main" } })
          });
        }
        if (req.url().includes("/code-editor/git/diff?path=server.js")) {
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data: { original: "const value = 1;\n", modified: "const value = 2;\n" }
            })
          });
        }
        if (req.url().endsWith("/code-editor/apply")) {
          const payload = JSON.parse(req.postData());
          applied.push(payload);
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data: applied.length === 1 ? { ...testedReceipt, status: "queued" } : buildFailedReceipt
            })
          });
        }
        const url = new URL(req.url());
        if (url.pathname.endsWith("/code-editor/publication/history"))
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ success: true, data: [buildFailedReceipt] })
          });
        if (url.pathname.endsWith("/code-editor/publication/log") && url.searchParams.get("phase") === "build") {
          const offset = Number(url.searchParams.get("offset"));
          logOffsets.push(offset);
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data:
                offset === 0
                  ? { lines: ["Docker build started"], next: 1 }
                  : { lines: ["Docker build failed"], next: null }
            })
          });
        }
        if (req.url().endsWith("/code-editor/publish")) {
          pushed.push(JSON.parse(req.postData()));
          return req.respond({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              success: true,
              data: { id: "a".repeat(24), status: "ci", url: "https://github.com/past-team/widget/pull/123" }
            })
          });
        }
        req.continue();
      };
      own.page.on("request", interceptPublication);
      const applySelector = '[data-editor-action="apply_release"]';
      const releasesToggle = "[data-editor-releases] .dropdown-toggle";
      // The extraction dialog can still be restoring focus after the file tree updates.
      await own.page.waitForSelector(".swal2-container", { hidden: true });
      await own.page.click(releasesToggle);
      await own.page.waitForSelector(applySelector, { visible: true });
      await own.page.focus(applySelector);
      await own.page.keyboard.press("Escape");
      await own.page.waitForSelector(applySelector, { hidden: true });
      assert.equal(await own.page.$eval(releasesToggle, el => el.getAttribute("aria-expanded")), "false");
      const openApply = async () => {
        await own.page.waitForSelector(applySelector + ":enabled");
        await own.page.$eval(applySelector, e => e.click());
        await own.page.waitForFunction(() =>
          document.querySelector(".swal2-html-container")?.innerText.includes("Source checks and tests run")
        );
        assert.equal(await own.page.$(".swal2-radio input"), null);
        assert.deepEqual(
          await own.page.$$eval(".swal2-html-container details > summary", rows => rows.map(row => row.textContent)),
          ["Modified · server.js", "Added · second.css"]
        );
      };
      await openApply();
      await own.page.$eval(".swal2-html-container details > summary", e => e.click());
      await own.page.waitForSelector(".swal2-html-container .monaco-diff-editor");
      await own.page.$eval(".swal2-cancel", e => e.click());
      await own.page.waitForSelector(applySelector + ":enabled");
      assert.deepEqual(applied, []);

      await openApply();
      await own.page.$eval(".swal2-confirm", e => e.click());
      const release = "[data-editor-release]";
      await own.page.waitForSelector(release + ' > details[open] [role="progressbar"][aria-valuenow="0"]', {
        visible: true
      });
      assert.deepEqual(applied, [{ revision: "a".repeat(64), runTests: true }]);
      await own.page.waitForFunction(() => window.App.socket.connected);
      const live = (step, logs) =>
        services.realtime.emitLocalUser(String(owner._id), "code-editor:publication", {
          ...testedReceipt,
          status: "checking",
          step,
          logs
        });
      live("runner", { runner: { lines: ["Installing dependencies"] } });
      await own.page.waitForFunction(
        selector => document.querySelector(selector + " pre")?.textContent === "Installing dependencies",
        {},
        release
      );
      live("tests", {
        runner: { lines: ["Installing dependencies", "Ready"] },
        checks: { lines: ["Source checks passed"] },
        tests: { lines: ["Test 1 passed"] }
      });
      await own.page.waitForFunction(
        selector => document.querySelector(selector + " pre")?.textContent === "Test 1 passed",
        {},
        release
      );
      assert.ok(await own.page.$(release + ' [data-release-step="runner"][data-state="done"]'));
      assert.ok(await own.page.$(release + ' [data-release-step="tests"][aria-current="step"]'));
      assert.equal(
        await own.page.$eval(release + " [role=progressbar]", bar => bar.getAttribute("aria-valuenow")),
        "50"
      );
      live("tests", { tests: { lines: ["Test 1 passed", "Test 2 passed"] } });
      await own.page.waitForFunction(
        selector => {
          const log = document.querySelector(selector + " pre");
          return log?.innerText === "Test 1 passed\nTest 2 passed" && getComputedStyle(log).whiteSpace === "pre-wrap";
        },
        {},
        release
      );

      await openApply();
      await own.page.$eval(".swal2-confirm", e => e.click());
      const buildLog = release + ' [data-editor-release-log="build"]';
      const releaseSummary = release + " > details > summary";
      await own.page.waitForFunction(
        selector => {
          const summary = document.querySelector(selector);
          return summary?.innerText.includes("Release stopped") && !summary.parentElement.open;
        },
        {},
        releaseSummary
      );
      await own.page.$eval(releaseSummary, summary => summary.click());
      await own.page.waitForFunction(
        selector => {
          const panel = document.querySelector(selector);
          return (
            panel?.querySelector('[data-release-step="build"][data-state="failed"]') &&
            panel.innerText.includes("Release stopped") &&
            panel.innerText.includes("Source checks and tests passed") &&
            panel.innerText.includes("Exit status: 23")
          );
        },
        {},
        release
      );
      assert.ok(await own.page.$(release + ' [data-release-step="tests"][data-state="done"]'));
      await own.page.$eval(buildLog, e => e.click());
      await own.page.waitForFunction(
        selector => document.querySelector(selector + " pre")?.textContent.includes("Docker build failed"),
        {},
        release
      );
      const buildDetails = ".swal2-html-container > div > details details:nth-of-type(4)";
      await own.page.$eval('[data-editor-action="publication_history"]', e => e.click());
      await own.page.waitForSelector(".swal2-html-container > div > details > summary", { visible: true });
      await own.page.$eval(".swal2-html-container > div > details > summary", e => e.click());
      await own.page.$eval(buildDetails + " summary", e => e.click());
      await own.page.waitForFunction(
        selector => document.querySelector(selector + " pre")?.textContent.includes("Docker build started"),
        {},
        buildDetails
      );
      await own.page.waitForSelector(buildDetails + " button", { visible: true });
      await own.page.$eval(buildDetails + " button", e => e.click());
      await own.page.waitForFunction(
        selector => {
          const detail = document.querySelector(selector);
          return (
            detail?.querySelector("pre").textContent.includes("Docker build failed") &&
            detail.querySelector("button").hidden
          );
        },
        {},
        buildDetails
      );
      assert.deepEqual(logOffsets, [0, 1], "load each page of build logs once");
      await own.page.$eval(".swal2-confirm", e => e.click());
      services.realtime.emitLocalUser(String(owner._id), "code-editor:publication", {
        id: "d".repeat(24),
        mode: "apply",
        liveProgress: true,
        status: "failed",
        step: "preparing",
        tests: "not_started",
        code: "publish_protected_path",
        blockedPath: "server.js"
      });
      await own.page.waitForFunction(
        selector => {
          const summary = document.querySelector(selector);
          return (
            summary?.innerText.includes("server.js must be tested and released through Push GitHub.") &&
            !summary.parentElement.open
          );
        },
        {},
        releaseSummary
      );
      assert.deepEqual(applied, [
        { revision: "a".repeat(64), runTests: true },
        { revision: "a".repeat(64), runTests: true }
      ]);
      assert.deepEqual(pushed, [], "Apply does not Push GitHub");

      stage = "explicit batch Push GitHub";
      await own.page.$eval('[data-editor-action="publish"]', e => e.click());
      await own.page.waitForFunction(() =>
        document.querySelector(".swal2-popup")?.textContent.includes("sample-team/widget")
      );
      assert.deepEqual(pushed, [], "the repository preview does not submit a push");
      const message = ".swal2-popup #code-editor-commit-message";
      const description = ".swal2-popup #code-editor-commit-description";
      await own.page.waitForSelector(message);
      await own.page.waitForSelector(description);
      await own.page.click(".swal2-confirm");
      await own.page.waitForSelector(".swal2-validation-message", { visible: true });
      assert.deepEqual(pushed, [], "a blank commit message prevents submission");
      await own.page.type(message, "Fix worker logging");
      await own.page.type(description, "Remove temporary logs.\nKeep error logs.");
      await own.page.click(".swal2-confirm");
      await own.page.waitForFunction(() =>
        document.querySelector("[data-code-editor]").innerText.includes("Waiting for GitHub CI")
      );
      assert.deepEqual(
        pushed,
        [
          {
            revision: "a".repeat(64),
            repository: "sample-team/widget",
            commitMessage: "Fix worker logging",
            commitDescription: "Remove temporary logs.\nKeep error logs."
          }
        ],
        "one explicit request submits the saved batch to the confirmed repository"
      );
      assert.equal(
        await own.page.$eval(
          "[data-code-editor]",
          e => e.innerText.includes("first.js") && e.innerText.includes("second.css")
        ),
        true
      );
      own.page.off("request", interceptPublication);
      await own.page.setRequestInterception(false);

      stage = "private preview controls, draft save, and ticket revocation";
      assert.deepEqual((await api(own.page, "/preview", null, "GET")).json.data, { enabled: false });
      const previewSetup = require("../../services/codeEditorPreviewSetup");
      const originalSetupStatus = previewSetup.status;
      const originalSetupStart = previewSetup.start;
      const previewService = require("../../services/codeEditorPreview");
      const originalSettings = previewService.settings;
      const originalPreviewStart = previewService.start;
      try {
        const startButton = '[data-editor-action="preview_start"]';
        for (const repository of [null, "another-org/new-repository"]) {
          previewSetup.status = async () => ({ automatic: true, repository });
          await own.page.waitForSelector(".swal2-container", { hidden: true });
          await own.page.waitForSelector(startButton + ":enabled", { visible: true });
          const setupRequested = own.page.waitForResponse(
            r => r.url().endsWith("/code-editor/preview/setup") && r.status() === 200
          );
          if (repository) await own.page.locator(startButton + ":enabled").click();
          else {
            await own.page.focus(startButton);
            await own.page.keyboard.press("Enter");
          }
          await setupRequested;
          await own.page.waitForSelector(".swal2-deny", { visible: true });
          await own.page.click(".swal2-deny");
          await own.page.waitForSelector(".swal2-html-container ol", { visible: true });
          const guides = await own.page.$$eval(".swal2-html-container a", links => links.map(link => link.href));
          assert.deepEqual(
            guides,
            repository ? ["https://github.com/" + repository + "/blob/main/DEPLOYMENT.md#code-editor-live-preview"] : []
          );
          await own.page.click(".swal2-confirm");
          await own.page.waitForSelector(".swal2-popup", { hidden: true });
        }

        let setupState = { automatic: true };
        previewSetup.status = async () => setupState;
        previewSetup.start = async () => (setupState = { automatic: true, status: "running", step: "certificate" });
        await own.page.locator(startButton + ":enabled").click();
        await own.page.waitForSelector(".swal2-confirm", { visible: true });
        await own.page.click(".swal2-confirm");
        await own.page.waitForSelector('[data-preview-step="certificate"][data-preview-step-state="running"]');
        setupState = { automatic: true, status: "failed", step: "https", error: "preview_setup_https" };
        await own.page.waitForSelector('[data-preview-step="https"][data-preview-step-state="failed"]');
        await own.page.waitForSelector(".swal2-confirm", { visible: true });
        await own.page.click(".swal2-confirm");
        await own.page.waitForSelector('[data-preview-step="certificate"][data-preview-step-state="running"]');
        setupState = { automatic: true, status: "completed", step: "access" };
        previewService.settings = async () => ({ enabled: true });
        await own.page.waitForSelector(".swal2-popup", { hidden: true });
        previewService.start = async () => ({ enabled: true, status: "starting" });
        await own.page.locator(startButton + ":enabled").click();
        await own.page.waitForSelector('[data-editor-action="preview_stop"]', { visible: true });
        assert.equal(await own.page.$(".swal2-popup"), null);
      } finally {
        previewSetup.status = originalSetupStatus;
        previewSetup.start = originalSetupStart;
        previewService.settings = originalSettings;
        previewService.start = originalPreviewStart;
      }
      const other = await pageFor(1);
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
        assert.equal(
          (
            await api(page, "/upload", {
              path: "preview-not-supported.txt",
              base64: Buffer.from("outside").toString("base64")
            })
          ).status,
          200
        );
        const current = await api(page, "/file?path=" + file, null, "GET");
        await page.waitForSelector(controls("start"), { visible: true });
        await page.click(controls("start"));
        await statusReady();
        await page.waitForSelector(controls("start"), { hidden: true });
        await page.waitForSelector(controls("stop"), { visible: true });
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

        assert.match(
          await page.$eval("[data-editor-preview-pending]", el => el.textContent),
          /preview-not-supported\.txt/
        );
        await page.waitForSelector(controls("beside"), { visible: true });
        assert.equal(
          await page.$eval(
            "[data-editor-preview-refresh]",
            el => el.textContent === App.t("code_editor.preview_reload_done")
          ),
          true
        );
        await page.select("[data-editor-preview-size]", "tablet");
        await page.evaluate(() => {
          window.open = (_url, _name, features) => {
            const doc = document.implementation.createHTMLDocument("preview");
            const box = {
              opener: window,
              closed: false,
              document: doc,
              close() {
                this.closed = true;
              }
            };
            const create = doc.createElement.bind(doc);
            doc.createElement = tag => {
              const el = create(tag);
              if (tag === "form")
                el.submit = () => {
                  window.handoff = {
                    features,
                    isolated: !box.opener,
                    action: el.action,
                    method: el.method,
                    size: el.elements.size.value,
                    ticket: el.elements.ticket.value
                  };
                };
              return el;
            };
            return box;
          };
        });
        await page.$eval(controls("beside"), el => el.click());
        await page.waitForFunction(() => window.handoff?.size === "tablet");
        const handoff = await page.evaluate(() => window.handoff);
        assert.match(handoff.features, /popup=yes/);
        assert.ok(handoff.isolated);
        assert.equal(handoff.action, previewOrigin + "/__editor-preview/session");
        assert.equal(handoff.method, "post");
        const { json: issued } = await api(page, "/preview/ticket", {});
        assert.match(issued.data.ticket, /^[a-f0-9]{64}$/);
        const exchange = (kind, token) =>
          fetch("http://127.0.0.1:" + server.address().port + "/api/code-editor-preview-access", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, token })
          });
        const view = await (await exchange("ticket", handoff.ticket)).json();
        assert.equal((await exchange("grant", view.grant)).status, 200);
        const { grant } = await (await exchange("ticket", issued.data.ticket)).json();
        const revoke = page.waitForResponse(r => r.url().endsWith("/preview/leave") && r.status() === 200);
        await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
        await revoke;
        assert.equal((await exchange("grant", view.grant)).status, 403);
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
        await page.waitForSelector(controls("stop"), { hidden: true });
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

      // Exact 12 MiB upload fits the dedicated parser, including JSON/base64 overhead.
      const maxUpload = await api(own.page, "/upload", {
        path: "large.bin",
        base64: Buffer.alloc(12 * 1024 * 1024, 1).toString("base64")
      });
      assert.equal(maxUpload.status, 200);
      assert.equal(
        (await api(own.page, "/check", { path: "x.ejs", content: "<% globalThis.__editorExecuted = true; %>" })).status,
        200
      );
      assert.equal(await own.page.evaluate(() => typeof globalThis.__editorExecuted), "undefined");
      assert.equal(await own.page.evaluate(() => Boolean(globalThis.define?.amd)), false);
      await own.page.addScriptTag({ url: base + "/plugins/custom/jstree/jstree.bundle.js" });
      assert.equal(await own.page.evaluate(() => typeof jQuery.fn.jstree), "function");
      await other.page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1);
      assert.deepEqual((await api(other.page, "", null, "GET")).json.data.entries, []);
      assert.equal((await api(other.page, "/file?path=sample-en-light-1280.js", null, "GET")).status, 404);
      const read = await pageFor(2);
      assert.equal((await api(read.page, "", null, "GET")).status, 403);
      assert.equal(
        await read.page.evaluate(async () => (await fetch("/API/ADMIN/CODE-EDITOR/vendor/vs/loader.js")).status),
        403
      );
      assert.equal((await api(read.page, "/check", { path: "x.js", content: "" })).status, 403);
      const denied = await own.page.evaluate(
        async () =>
          (
            await fetch("/api/admin/code-editor/create", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ path: "csrf.js" })
            })
          ).status
      );
      assert.equal(denied, 403);
      assert.equal((await api(own.page, "/create", { path: "../escape.js" })).status, 400);
      const AuthSession = require("../../models/AuthSession");
      await require("../../models/AdminTrustedDevice").updateMany(
        { user: owner._id },
        { $set: { revokedAt: new Date() } }
      );
      assert.equal((await api(own.page, "/create", { path: "expired.js" })).status, 403);
      await own.context.close();
      await other.context.close();
      await read.context.close();
      assert.deepEqual(errors, []);
      console.log("Code editor: 12/12 locale/theme/viewport combinations and API boundaries passed");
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
