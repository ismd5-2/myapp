"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
test(
  "Configuration Center stages every JSON type, masks new secrets and restores an imported change through history",
  { timeout: 120000 },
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
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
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
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=configs", { waitUntil: "networkidle0" });
      await page.waitForSelector("[data-config-center]");
      const click = key =>
        page.evaluate(
          key =>
            [...document.querySelectorAll("[data-config-center] button")]
              .find(button => button.textContent.trim() === App.t("nc." + key))
              .click(),
          key
        );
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
        await page.$eval("[data-config-center] pre", element => element.textContent),
        new RegExp(secret)
      );
      const apply = async () => {
        const done = page.waitForResponse(
          response =>
            response.request().method() === "POST" && /\/configs\/center\/plans\/[^/]+\/apply$/.test(response.url())
        );
        await click("config_apply");
        await page.waitForSelector(".swal2-confirm", { visible: true });
        await page.click(".swal2-confirm");
        const response = await done;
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
