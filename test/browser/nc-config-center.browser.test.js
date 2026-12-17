"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
test(
  "Configuration Center stages every JSON type, masks new secrets and restores an imported change through history",
  { timeout: 240000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_config_browser" });
    let browser, server;
    const previous = process.env.APP_URL,
      secret = "private-nc-typed-browser-fixture";
    try {
      await mongoose.connection.dropDatabase();
      const longText = "Đoạn này " + "dài <img src=x onerror=window.configXss=1> ".repeat(70) + "ơi là dài.";
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "nc_mobile_long_text", type: "string", value: longText },
        {
          key: "nc_mobile_long_json",
          type: "object",
          value: { entries: Array.from({ length: 100 }, (_, i) => ({ key: i, value: longText })), tail: "json end" }
        },
        { key: "nc_mobile_delete", type: "string", value: "keep until apply" }
      ]);
      await services.config.load();
      const user = await User.create({
        username: "nc_typed_configs",
        name: "Typed configs fixture",
        email: "nc-typed-configs@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "typed browser fixture", ip: "127.0.0.1" });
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
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 900 });
      await page.setCookie(...(await sessionCookies(base, session.token)), {
        name: "qit_cookie_consent",
        value: "v1_necessary",
        url: base
      });
      const openConfigs = async () => {
        await page.goto(base + "/admin?tab=configs", { waitUntil: "load" });
        await page.waitForSelector('[data-admin-view="configs"] [data-config-center] [data-config-table] tbody tr');
      };
      await openConfigs();
      const click = key =>
        page.evaluate(
          key =>
            [...document.querySelectorAll("[data-config-center] button")]
              .find(button => button.textContent.trim() === App.t("nc." + key))
              .click(),
          key
        );
      let historyRequests = 0;
      page.on("request", request => {
        if (request.url().includes("/configs/center/history?")) historyRequests++;
      });
      const closeModal = selector =>
        page.$eval(selector, content => content.closest(".modal").querySelector(".modal-header button").click());
      const screenshots = process.env.CONFIG_CENTER_SCREENSHOT_DIR;
      if (screenshots) await require("node:fs/promises").mkdir(screenshots, { recursive: true });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 768, 1280]) {
            await page.setViewport({ width, height: 900, hasTouch: true });
            await page.setCookie({ name: "lang", value: lang, url: base });
            const beforeHistory = historyRequests;
            await openConfigs();
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            assert.equal(historyRequests, beforeHistory, "history is fetched only on demand");
            await page.evaluate(() => {
              const input = document.querySelector('[data-config-center] input[type="search"]');
              input.value = "nc_mobile";
              input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.waitForFunction(() => document.querySelectorAll("[data-config-key^=nc_mobile]").length === 3);
            const layout = await page.evaluate(async () => {
              await document.fonts.ready;
              const root = document.querySelector("[data-config-center]"),
                table = root.querySelector("[data-config-table]"),
                value = root.querySelector('[data-config-key="nc_mobile_long_text"] td:nth-child(3)');
              return {
                pageFits: document.documentElement.scrollWidth <= innerWidth + 1,
                horizontal: table.scrollWidth > table.clientWidth,
                tableLast: root.lastElementChild.contains(table),
                draftBefore: Boolean(
                  root.querySelector("[data-config-pending]").compareDocumentPosition(table) &
                  Node.DOCUMENT_POSITION_FOLLOWING
                ),
                rowHeight: value.parentElement.getBoundingClientRect().height,
                value: value.textContent,
                tailFits:
                  value.querySelector(".config-center-value-end").getBoundingClientRect().right <=
                  value.getBoundingClientRect().right + 1,
                historyHidden: root.querySelector("[data-config-history]").hidden
              };
            });
            assert.equal(layout.pageFits, true);
            if (width < 800) assert.equal(layout.horizontal, true);
            assert.equal(layout.tableLast, true);
            assert.equal(layout.draftBefore, true);
            assert.equal(layout.historyHidden, true);
            assert.ok(layout.rowHeight < 100);
            assert.equal(layout.tailFits, true, "the suffix remains visible inside the value column");
            assert.ok(layout.value.startsWith("Đoạn này ") && layout.value.endsWith("ơi là dài."));
            assert.ok(Array.from(layout.value).length <= 100 && layout.value.includes(" … "));
            assert.equal(await page.evaluate(() => window.configXss), undefined);
            if (screenshots)
              await page.screenshot({
                path: screenshots + "/config-" + lang + "-" + theme + "-" + width + ".png",
                fullPage: true
              });
            if (layout.horizontal) {
              const [scrolled, reset] = await page.$eval("[data-config-table]", table => {
                table.scrollTo({ left: table.scrollWidth, behavior: "instant" });
                const scrolled = table.scrollLeft;
                table.scrollTo({ left: 0, behavior: "instant" });
                return [scrolled, table.scrollLeft];
              });
              assert.ok(scrolled > 0);
              assert.ok(reset <= 1);
            }
            const preview = '[data-config-key="nc_mobile_long_text"] td:nth-child(3) button';
            await page.waitForFunction(
              selector => {
                const button = document.querySelector(selector);
                if (!button || button.disabled || button.closest("[inert]")) return false;
                button.click();
                return true;
              },
              {},
              preview
            );
            await page.waitForSelector(".modal.show .config-center-full-value", { visible: true });
            assert.equal(await page.$eval(".config-center-full-value", el => el.textContent), longText);
            assert.equal(await page.$eval(".config-center-full-value", el => el.children.length), 0);
            await closeModal(".config-center-full-value");
            await click("config_new");
            await page.waitForSelector(".modal.show [data-config-editor]", { visible: true });
            await closeModal("[data-config-editor]");
            await click("config_show_history");
            await page.waitForSelector(".modal.show [data-config-history]", { visible: true });
            await page.waitForFunction(() => document.querySelector("[data-config-history] tbody tr"));
            assert.ok(historyRequests > beforeHistory);
            await closeModal("[data-config-history]");
            assert.equal(await page.$(".modal.show"), null);
            assert.equal(await page.$(".modal-backdrop"), null);
            console.log("Config mobile matrix", lang, theme, width, "PASS");
          }
      // Row edit uses the original full value; cancellation never stages a mutation.
      const rowAction = async (key, label) => {
        const selector = '[data-config-key="' + key + '"]';
        await page.$eval("[data-config-table]", el => (el.scrollLeft = el.scrollWidth));
        if (!(await page.$(selector + " .dropdown-menu.show"))) {
          const toggle = selector + ' [data-bs-toggle="dropdown"]';
          await page.$eval(toggle, el =>
            el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
          );
          assert.equal(
            await page.$eval(toggle, el => {
              const box = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            }),
            true
          );
          await page.click(toggle);
        }
        await page.waitForSelector(selector + " .dropdown-menu.show", { visible: true });
        const entry = await page.evaluateHandle(
          ({ selector, label }) =>
            [...document.querySelectorAll(selector + " .dropdown-item")].find(
              button => button.textContent.trim() === App.t("nc." + label)
            ),
          { selector, label }
        );
        const box = await entry.asElement().boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= 900, "menu action fits viewport");
        assert.ok(await entry.asElement().isIntersectingViewport());
        await entry.asElement().click();
        await entry.dispose();
      };
      await page.setViewport({ width: 390, height: 900, hasTouch: true });
      await page.evaluate(() => {
        const input = document.querySelector('[data-config-center] input[type="search"]');
        input.value = "nc_mobile_long_text";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(() => document.querySelectorAll("[data-config-key]").length === 1);
      await rowAction("nc_mobile_long_text", "config_edit");
      await page.waitForSelector(".modal.show [data-config-editor]", { visible: true });
      assert.equal(
        await page.$eval('[data-config-editor] input[type="text"]:not(:disabled)', el => el.value),
        longText
      );
      await closeModal("[data-config-editor]");
      await rowAction("nc_mobile_long_text", "config_edit");
      await page.$eval('[data-config-editor] input[type="text"]:not(:disabled)', el => (el.value = "keep this draft"));
      await click("config_stage");
      await page.waitForSelector("[data-config-pending] code");
      await Config.updateOne(
        { key: "nc_mobile_long_text" },
        { $set: { value: "updated elsewhere" }, $inc: { revision: 1 } }
      );
      const conflictResponse = page.waitForResponse(
        response => response.request().method() === "POST" && response.url().endsWith("/configs/center/preview")
      );
      await click("config_preview");
      assert.equal((await conflictResponse).status(), 409);
      await page.waitForFunction(
        () =>
          document.querySelector('[data-config-center] [role="status"]')?.textContent ===
          App.t("nc.config_conflict_recovery")
      );
      await click("config_refresh");
      await page.waitForFunction(() =>
        document.querySelector('[data-config-key="nc_mobile_long_text"]')?.textContent.includes("updated elsewhere")
      );
      await rowAction("nc_mobile_long_text", "config_edit");
      assert.equal(
        await page.$eval('[data-config-editor] input[type="text"]:not(:disabled)', el => el.value),
        "updated elsewhere"
      );
      await click("config_load_draft");
      await page.waitForFunction(
        () =>
          document.querySelector('[data-config-editor] input[type="text"]:not(:disabled)')?.value === "keep this draft"
      );
      await closeModal("[data-config-editor]");
      await click("config_remove_draft");
      await page.evaluate(() => {
        const input = document.querySelector('[data-config-center] input[type="search"]');
        input.value = "nc_mobile";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(() => document.querySelectorAll("[data-config-key]").length === 3);
      // Delete confirmation only stages after acceptance; cancellation preserves data.
      await rowAction("nc_mobile_delete", "config_delete");
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-container", { hidden: true });
      assert.equal(await page.$eval("[data-config-pending]", el => el.querySelectorAll("code").length), 0);
      await rowAction("nc_mobile_delete", "config_delete");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() =>
        document.querySelector("[data-config-pending] code")?.textContent.includes(App.t("nc.config_operation_delete"))
      );
      assert.ok(await Config.exists({ key: "nc_mobile_delete" }));
      await click("config_remove_draft");
      const fixtures = [
        { key: "nc_typed_string", type: "string", value: "Unicode Việt" },
        { key: "nc_typed_number", type: "number", value: 1.25 },
        { key: "nc_typed_boolean", type: "boolean", value: true },
        { key: "nc_typed_array", type: "array", value: [1, "Việt"] },
        { key: "nc_typed_object", type: "object", value: { enabled: true } },
        { key: "nc_typed_null", type: "null", value: null },
        { key: "smtp_password", type: "string", value: secret, secret: true }
      ];
      for (const fixture of fixtures) {
        await click("config_new");
        const fields = await page.evaluate(fixture => {
          const form = document.querySelector("[data-config-editor] form"),
            control = key =>
              document.getElementById(
                [...form.querySelectorAll("label")].find(label => label.textContent === App.t("nc." + key)).htmlFor
              );
          const key = control("config_key");
          key.value = fixture.key;
          key.dispatchEvent(new Event("change", { bubbles: true }));
          const type = control("config_type");
          type.value = fixture.type;
          type.dispatchEvent(new Event("change", { bubbles: true }));
          if (fixture.secret) {
            const mode = control("config_secret_action");
            mode.value = "replace";
            mode.dispatchEvent(new Event("change", { bubbles: true }));
          }
          const value = control("config_value");
          if (fixture.type === "boolean") value.checked = fixture.value;
          else
            value.value = ["object", "array"].includes(fixture.type)
              ? JSON.stringify(fixture.value)
              : String(fixture.value ?? "");
          return {
            secretInput: value.type,
            publicDisabled: control("config_public").disabled,
            valueDisabled: value.disabled
          };
        }, fixture);
        if (fixture.secret) {
          assert.equal(fields.secretInput, "password");
          assert.equal(fields.publicDisabled, true);
        }
        if (fixture.type === "null") assert.equal(fields.valueDisabled, true);
        await click("config_stage");
      }
      assert.equal(await Config.countDocuments({ key: /^nc_typed_/ }), 0, "staging is local until review and apply");
      const previewResponse = page.waitForResponse(
        response => response.request().method() === "POST" && response.url().endsWith("/configs/center/preview")
      );
      await click("config_preview");
      const preview = await previewResponse;
      assert.equal(preview.status(), 200);
      assert.doesNotMatch(
        await page.$eval("[data-config-preview]", element => element.textContent),
        new RegExp(secret)
      );
      const apply = async () => {
        // The preview response can arrive before the application enables Apply and closes History.
        await page.waitForFunction(() => {
          const controls = document.querySelectorAll("[data-config-pending] button");
          const apply = [...controls].find(button => button.textContent.trim() === App.t("nc.config_apply"));
          return (
            apply && !apply.hidden && !apply.disabled && !document.querySelector(".modal.show [data-config-history]")
          );
        });
        const [response] = await Promise.all([
          page.waitForResponse(
            response =>
              response.request().method() === "POST" && /\/configs\/center\/plans\/[^/]+\/apply$/.test(response.url())
          ),
          (async () => {
            await click("config_apply");
            await page.locator(".swal2-confirm").click();
          })()
        ]);
        assert.equal(response.status(), 200);
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-config-center] button")].find(
              button => button.textContent.trim() === App.t("nc.config_preview")
            )?.disabled === false
        );
        return (await response.json()).data;
      };
      const applied = await apply();
      assert.ok(applied.historyId);
      for (const fixture of fixtures.filter(row => !row.secret))
        assert.deepEqual((await Config.findOne({ key: fixture.key })).value, fixture.value);
      assert.match((await Config.findOne({ key: "smtp_password" })).value, /^v[12]\./);
      // A masked export is an omission for imports, never an instruction to clear a secret.
      const exported = await page.evaluate(async () => (await App.request("/api/admin/configs/center/export")).data);
      assert.doesNotMatch(JSON.stringify(exported), new RegExp(secret));
      await page.evaluate(() => {
        const input = document.querySelector('[data-config-center] input[type="file"]'),
          files = new DataTransfer();
        files.items.add(
          new File(
            [
              JSON.stringify({
                format: "app-config-v1",
                items: [
                  { key: "nc_typed_number", type: "number", value: 9 },
                  { key: "smtp_password", type: "string", value: "", masked: true }
                ]
              })
            ],
            "configs.json",
            { type: "application/json" }
          )
        );
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click("config_import");
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-config-center] code")].some(node =>
          node.textContent.includes("nc_typed_number")
        )
      );
      const secondPreview = page.waitForResponse(
        response => response.request().method() === "POST" && response.url().endsWith("/configs/center/preview")
      );
      await click("config_preview");
      assert.equal((await secondPreview).status(), 200);
      await apply();
      assert.equal((await Config.findOne({ key: "nc_typed_number" })).value, 9);
      assert.equal(services.config.get("smtp_password"), secret);
      await click("config_show_history");
      await page.waitForSelector(".modal.show [data-config-history]", { visible: true });
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-config-history] button")].some(
          button => button.textContent.trim() === App.t("nc.config_restore")
        )
      );
      const restoreResponse = page.waitForResponse(
        response =>
          response.request().method() === "POST" && /\/configs\/center\/history\/[^/]+\/preview$/.test(response.url())
      );
      await page.evaluate(() =>
        [...document.querySelectorAll("[data-config-center] button")]
          .find(button => button.textContent.trim() === App.t("nc.config_restore"))
          .click()
      );
      assert.equal((await restoreResponse).status(), 200);
      await apply();
      assert.equal((await Config.findOne({ key: "nc_typed_number" })).value, 1.25);
      await click("config_new");
      const custom = await page.evaluate(() => {
        const form = document.querySelector("[data-config-editor] form"),
          control = key =>
            document.getElementById(
              [...form.querySelectorAll("label")].find(label => label.textContent === App.t("nc." + key)).htmlFor
            );
        const input = control("config_key");
        input.value = "nc_extra_password";
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return { type: control("config_value").type, publicDisabled: control("config_public").disabled };
      });
      assert.deepEqual(custom, { type: "password", publicDisabled: true });
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
    }
  }
);
