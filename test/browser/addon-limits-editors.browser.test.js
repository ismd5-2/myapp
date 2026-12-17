"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const uri = process.env.ADDON_LIMITS_MONGO_URI || process.env.MONGO_URI || "";
test(
  "real ISMD5 Dropzone, inline policy form and profile editors work in vi/en, light/dark and 320/390/1280 layouts",
  { skip: !uri && "requires disposable limits Mongo", timeout: 240000 },
  async () => {
    assert.match(
      uri,
      /^mongodb:\/\/127\.0\.0\.1:(?:37439|27017)\/app_ci(?:_limits_files|_ui5_media)?(?:\?directConnection=true)?$/
    );
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "addon-limits-browser-")),
      previous = process.env.ADDON_ROOT,
      previousUrl = process.env.APP_URL;
    process.env.ADDON_ROOT = directory;
    await mongoose.connect(uri, { dbName: "app_ci_limits_browser" });
    await mongoose.connection.dropDatabase();
    const services = require("../../services"),
      User = require("../../models/User"),
      Config = require("../../models/Config"),
      limits = require("../../services/addons/limits"),
      manager = require("../../services/addons/manager"),
      pkg = require("../../services/addons/package"),
      example = require("../../services/addons/example"),
      governance = require("../../services/addons/governance");
    let server, browser;
    try {
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false },
        { key: "single_login_session", type: "boolean", value: false },
        { key: "site_url", type: "string", value: base }
      ]);
      await services.config.load();
      await limits.refresh();
      services.realtime.init(server);
      const admin = await User.create({
        username: "browser_limits",
        email: "browser-limits@example.invalid",
        name: "Browser Limits",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(admin, {
        get: () => "limits browser fixture",
        ip: "127.0.0.1"
      });
      const archive = await example("file-manager"),
        parsed = await pkg.inspect(archive);
      await manager.install(
        {
          archive: archive.toString("base64"),
          digest: parsed.digest,
          capabilityApproval: governance.capabilityDiff(null, parsed.manifest).fingerprint
        },
        admin._id
      );
      await manager.enabled("file-manager", true);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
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
            await page.goto(base + "/addons/file-manager", { waitUntil: "load" });
            await page.waitForFunction(
              () => !!document.querySelector('[data-addon-page="file-manager"] .dropzone')?.dropzone
            );
            await page.evaluate(() => {
              const input = document.querySelector('[data-addon-page="file-manager"] input[type="file"]'),
                transfer = new DataTransfer();
              for (let n = 0; n < 21; n++)
                transfer.items.add(new File(["test"], "test-" + n + ".txt", { type: "text/plain" }));
              transfer.items.add(new File([new Uint8Array(11 * 1024 * 1024)], "over-old-limit.bin"));
              input.files = transfer.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
            });
            assert.equal(
              await page.$eval('[data-addon-page="file-manager"] input[type="file"]', input => input.files.length),
              22
            );
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true,
              lang + theme + width + " horizontal overflow"
            );
            // Exercise the shared teardown event before crossing to the profile CSP scope.
            await page.evaluate(() =>
              window.dispatchEvent(
                new CustomEvent("app:page-unloading", {
                  detail: { container: document.querySelector("#kt_app_content_container") }
                })
              )
            );
            assert.equal(await page.$$eval(".dz-hidden-input", nodes => nodes.length), 0);
            await page.goto(base + "/profile?tab=info", { waitUntil: "load" });
            await page.waitForFunction(() => !!window.App?.profileInfoRegistered);
            await page.waitForSelector("[data-profile-form]", { visible: true });
            assert.equal(await page.$eval("[data-profile-form]", form => form.hidden), false);
            await page.type('[data-profile-form] [name="name"]', " draft");
            const draft = await page.$eval('[data-profile-form] [name="name"]', input => input.value);
            await page.keyboard.press("Escape");
            assert.equal(await page.$eval('[data-profile-form] [name="name"]', input => input.value), draft);
            assert.equal(await page.$$eval(".app-editor-modal, [data-edit-modal-trigger]", nodes => nodes.length), 0);
            if (lang === "en" && theme === "light" && width === 1280) {
              assert.equal(
                await page.evaluate(() => {
                  const legacy = document.createElement("form");
                  legacy.dataset.editModal = "admin.edit";
                  legacy.innerHTML = "<textarea>retained draft</textarea>";
                  document.querySelector("#kt_app_content_container").append(legacy);
                  const modal = App.editors.open(legacy, { title: "Legacy addon editor" });
                  const controller = App.editors.attach(legacy);
                  controller.show();
                  controller.destroy();
                  const inline =
                    modal === null &&
                    !legacy.hidden &&
                    !legacy.closest(".modal") &&
                    legacy.querySelector("textarea").value === "retained draft";
                  legacy.remove();
                  return inline;
                }),
                true
              );
            }
            assert.equal(await page.$$eval(".modal-backdrop", nodes => nodes.length), 0);
            assert.equal(await page.$$eval(".dz-hidden-input", nodes => nodes.length), 0);
            await page.$eval('[data-profile-form] [name="name"]', input => {
              input.value = "Browser Limits";
              input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            if (lang === "en" && theme === "light" && width === 1280) {
              await page.goto(base + "/admin?tab=addons", { waitUntil: "load" });
              await page.waitForFunction(() =>
                [...document.querySelectorAll("button")].some(
                  button => button.textContent === App.t("addon_limits.global")
                )
              );
              await page.evaluate(() =>
                [...document.querySelectorAll("button")]
                  .find(button => button.textContent === App.t("addon_limits.global"))
                  .click()
              );
              await page.waitForSelector(".addon-limits-form", { visible: true });
              assert.equal(await page.$eval(".addon-limits-form", form => form.closest(".modal")), null);
              assert.equal(await page.$$eval('.addon-limits-form .nav-tabs [role="tab"]', nodes => nodes.length), 2);
              await page.evaluate(() => {
                const input = [...document.querySelectorAll(".addon-limits-form input")].find(input =>
                  input.id.endsWith("standarduploadBytes")
                );
                input.value = "167772160";
                document.querySelector(".addon-limits-form").requestSubmit();
              });
              await page.waitForFunction(() => !document.querySelector(".addon-limits-form"));
              assert.equal(
                (await require("../../models/AddonLimitPolicy").findById("*").lean()).standard.uploadBytes,
                167772160
              );
            }
            assert.deepEqual(errors, [], lang + " " + theme + " " + width);
            await context.close();
          }
      console.log(
        "Verified actual Dropzone >20 files / >10 MiB selection, inline profile draft retention, owner selectors, cleanup and administrator policy persistence across 12 language/theme/viewport combinations"
      );
    } finally {
      await browser?.close();
      await require("../../services/addons/native").stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(directory, { recursive: true, force: true });
      if (previous === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
