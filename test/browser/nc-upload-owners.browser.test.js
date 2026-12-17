"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
test(
  "six core upload owners retain their actual limits, selection and navigation across vi/en theme and viewport combinations",
  { timeout: 600000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "app-nc-upload-owners-")),
      priorRoot = process.env.CODE_EDITOR_ROOT,
      priorUrl = process.env.APP_URL;
    process.env.CODE_EDITOR_ROOT = temporary;
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_upload_owners" });
    let server, browser;
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" }
      ]);
      await services.config.load();
      const user = await User.create({
        username: "nc_upload_owner",
        name: "Upload matrix fixture",
        email: "nc-upload-owner@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "upload owners fixture", ip: "127.0.0.1" });
      const archive = (await require("../../services/addons/example")("file-manager")).toString("base64");
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const owners = [
        {
          id: "backup",
          route: "/admin?tab=backups",
          input: '[data-backup-upload] input[type="file"]',
          name: "fixture.tar.gz",
          type: "application/gzip",
          content: "inert-backup-selection",
          multiple: false
        },
        {
          id: "assets",
          route: "/admin?tab=layout&editor=assets",
          input: '[data-appearance-studio] input[type="file"]',
          name: "fixture.png",
          type: "image/png",
          content: "inert-image-selection",
          multiple: true
        },
        {
          id: "addons",
          route: "/admin?tab=addons",
          input: '[data-admin-panel] input[type="file"][accept*="zip"]',
          name: "fixture.zip",
          type: "application/zip",
          content: archive,
          encoded: true,
          multiple: false
        },
        {
          id: "editor",
          route: "/admin?tab=core&coreTab=codeEditor",
          input: "#code-editor-upload",
          name: "fixture.txt",
          type: "text/plain",
          content: "inert-workspace-selection",
          multiple: true
        },
        {
          id: "automation",
          route: "/admin?tab=automation",
          input: '[data-admin-panel] input[type="file"][accept*="aapkg"]',
          name: "fixture.json",
          type: "application/json",
          content: '{"formatVersion":1,"id":"nc_matrix","title":"Fixture","scopes":["ui.read"],"steps":[]}',
          multiple: false
        },
        {
          id: "transfer",
          route: "/admin?tab=core&coreTab=transfer",
          input: '[data-data-transfer] input[type="file"]',
          name: "fixture.json",
          type: "application/json",
          content: "{}",
          multiple: false
        }
      ];
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 900 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            for (const owner of owners) {
              require("../../middleware/rateLimit").reset();
              const writes = [],
                listener = request => {
                  if (
                    ["POST", "PUT", "PATCH", "DELETE"].includes(request.method()) &&
                    new URL(request.url()).pathname.startsWith("/api/admin/")
                  )
                    writes.push(request.url());
                };
              page.on("request", listener);
              // Background requests can continue after the Admin view and uploader are ready.
              await page.goto(base + owner.route, { waitUntil: "load" });
              await page.waitForFunction(
                input =>
                  document.querySelector("[data-admin-root]")?.dataset.adminView ===
                    new URLSearchParams(location.search).get("tab") &&
                  !!document.querySelector(input)?.closest(".dropzone")?.dropzone,
                {},
                owner.input
              );
              writes.length = 0;
              const inspectPath = "/api/admin/addons/inspect";
              const preview =
                owner.id === "addons"
                  ? page.waitForResponse(
                      response =>
                        response.request().method() === "POST" && new URL(response.url()).pathname === inspectPath
                    )
                  : null;
              const selection = await page.evaluate(owner => {
                const input = document.querySelector(owner.input),
                  zone = input.closest(".dropzone"),
                  content = owner.encoded ? Uint8Array.from(atob(owner.content), c => c.charCodeAt(0)) : owner.content;
                const files = new DataTransfer();
                files.items.add(new File([content], owner.name, { type: owner.type }));
                if (owner.multiple) files.items.add(new File([content], "second-" + owner.name, { type: owner.type }));
                input.files = files.files;
                input.dispatchEvent(new Event("change", { bubbles: true }));
                return {
                  names: [...input.files].map(file => file.name),
                  clear: !!zone.querySelector(".btn-light-danger"),
                  cloud: !!zone.querySelector("svg"),
                  action: !!zone.querySelector(".btn-success")
                };
              }, owner);
              assert.equal(selection.names.length, owner.multiple ? 2 : 1, owner.id);
              assert.equal(selection.clear, true, owner.id);
              assert.equal(selection.action, true, owner.id);
              // Wait for the ZIP preview itself. The page also runs background requests.
              if (preview) assert.equal((await preview).status(), 200, owner.id + ": archive preview");
              const clear = await page.waitForFunction(
                input => {
                  const zone = document.querySelector(input)?.closest(".dropzone");
                  const button = [...(zone?.querySelectorAll("button") || [])].find(
                    option => option.textContent.trim() === App.t("nc.upload_clear")
                  );
                  return button && !button.disabled ? button : false;
                },
                {},
                owner.input
              );
              try {
                await clear.evaluate(button => button.click());
              } finally {
                await clear.dispose();
              }
              await page.waitForFunction(input => document.querySelector(input).files.length === 0, {}, owner.input);
              assert.equal(
                await page.evaluate(async () => {
                  await document.fonts.ready;
                  return document.documentElement.scrollWidth <= innerWidth + 1;
                }),
                true,
                `${owner.id}/${lang}/${theme}/${width}`
              );
              if (lang === "vi" && theme === "light" && width === 390)
                await page.screenshot({ path: `/tmp/nc-upload-${owner.id}-390.jpg`, type: "jpeg", quality: 55 });
              await page.evaluate(() => App.navigate("/admin?tab=users"));
              await page.waitForSelector("[data-admin-users-body]");
              assert.ok(
                writes.every(url => owner.id === "addons" && new URL(url).pathname === inspectPath),
                owner.id + ": no implicit data writes on selection, clear or navigation"
              );
              assert.equal(
                await page.$$eval(".dz-hidden-input", elements => elements.length),
                0,
                owner.id + ": navigation cleanup"
              );
              assert.deepEqual(errors, [], owner.id);
              page.off("request", listener);
              console.log(`Upload owner ${owner.id}/${lang}/${theme}/${width} PASS`);
            }
            await context.close();
          }
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (priorRoot === undefined) delete process.env.CODE_EDITOR_ROOT;
      else process.env.CODE_EDITOR_ROOT = priorRoot;
      if (priorUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = priorUrl;
      await fs.rm(temporary, { recursive: true, force: true });
    }
  }
);
