"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

const uri = process.env.DB2_TEST_MONGO_URI || "";
test(
  "DB2 Chromium: Metronic collection drill-down, masked JSON, vi/en mobile responsive",
  {
    skip: uri ? false : "requires disposable DB2_TEST_MONGO_URI",
    timeout: 120000
  },
  async () => {
    if (!/^mongodb:\/\/127\.0\.0\.1:37029\/db2_ci\?/.test(uri)) throw Error("Unsafe browser Mongo URI");
    await mongoose.connect(uri, { dbName: "db2_ci_browser", serverSelectionTimeoutMS: 10000 });
    const connection = mongoose.connection;
    let server;
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
      await connection.dropDatabase();
      await connection.db.collection("db2_records").insertOne({
        name: "Visible value",
        password: "DB2_TOP_SECRET",
        nested: { note: "sample" }
      });
      const user = await User.create({
        name: "DB2 Browser Admin",
        username: "db2_browser_admin",
        email: "db2-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(user, { get: () => "DB2 Browser", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      for (const [lang, width] of [
        ["vi", 1280],
        ["en", 390]
      ]) {
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(() => document.querySelector("[data-db-explorer] tbody tr a"), { timeout: 60000 });
        const collectionSearch = (await page.$$("[data-db-explorer] input[type=search]"))[1];
        await collectionSearch.type("db2_records");
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("[data-db-explorer] tbody tr a")].some(a => a.textContent === "db2_records"),
          { timeout: 30000 }
        );
        await page.evaluate(() => {
          const link = [...document.querySelectorAll("[data-db-explorer] tbody tr a")].find(
            a => a.textContent === "db2_records"
          );
          if (!link) throw Error("Collection not found");
          link.click();
        });
        await page.waitForSelector("[data-db-documents] tbody tr", { timeout: 30000 });
        await page.click("[data-db-documents] tbody tr td:first-child a");
        await page.waitForFunction(
          () => {
            const card = document.querySelector("[data-db-documents]");
            return card && card.querySelector("pre")?.textContent.includes("Visible value");
          },
          { timeout: 30000 }
        );
        const result = await page.evaluate(() => {
          const table = document.querySelector("[data-db-documents]");
          return {
            visibleText: table.textContent,
            preview: table.querySelector("pre")?.textContent,
            inlineEditor: !!table.querySelector("textarea"),
            topNav: document.querySelector('[data-core-tab="explorer"]')?.tagName,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1
          };
        });
        assert.equal(result.topNav, "A");
        assert.equal(result.inlineEditor, false);
        assert.equal(result.overflow, false);
        assert.match(result.preview, /\[REDACTED\]/);
        assert.doesNotMatch(result.visibleText, /DB2_TOP_SECRET/);
        await page.waitForFunction(() => {
          const detail = document.querySelector("[data-db-document-detail]");
          const bounds = detail.getBoundingClientRect();
          return document.activeElement === detail && bounds.top >= 0 && bounds.top < innerHeight / 2;
        });
        const modal = ".app-editor-modal.show [data-db-document-dialog]";
        const fillField = async (index, key, type, value) => {
          await page.evaluate(
            (selector, index, key, type, value) => {
              const row = document.querySelectorAll(selector + " [data-db-editor-row]")[index];
              row.querySelector("[data-db-editor-key]").value = key;
              const mode = row.querySelector("[data-db-editor-type]");
              mode.value = type;
              mode.dispatchEvent(new Event("change", { bubbles: true }));
              const control = row.querySelector("[data-db-editor-value]");
              if (type === "boolean") control.checked = value;
              else control.value = value;
            },
            modal,
            index,
            key,
            type,
            value
          );
        };
        const addField = () =>
          page.$eval(modal, node =>
            [...node.querySelectorAll("button")]
              .find(b => b.textContent === App.t("database_explorer.add_field_row"))
              .click()
          );
        const save = async action => {
          const saved = page.waitForResponse(
            response =>
              response.url().endsWith("/database-explorer/document/" + action) && response.request().method() === "POST"
          );
          await page.$eval(modal + ' button[type="submit"]', button => button.click());
          await page.waitForSelector(".swal2-confirm", { visible: true });
          await page.click(".swal2-confirm");
          const response = await saved;
          assert.ok(response.ok(), "document " + action + " HTTP " + response.status());
          await page.waitForSelector(modal, { hidden: true });
        };

        await page.$eval("[data-db-add-document]", button => button.click());
        await page.waitForSelector(modal, { visible: true });
        assert.equal(await page.$eval(modal + " [data-db-editor-mode]", x => x.value), "fields");
        const name = "modal-" + lang;
        await fillField(0, "name", "text", name);
        await addField();
        await fillField(1, "description", "multiline", "line one\nline two");
        await addField();
        await fillField(2, "count", "number", "7");
        await addField();
        await fillField(3, "enabled", "boolean", true);
        await addField();
        await fillField(4, "scheduled", "json", '{"$date":"2026-11-29T00:00:00.000Z"}');
        await page.select(modal + " [data-db-editor-mode]", "json");
        const json = await page.$eval(modal + " [data-db-editor-json]", input => JSON.parse(input.value));
        assert.deepEqual(json, {
          name,
          description: "line one\nline two",
          count: 7,
          enabled: true,
          scheduled: { $date: "2026-11-29T00:00:00.000Z" }
        });
        await page.select(modal + " [data-db-editor-mode]", "fields");
        assert.equal(await page.$eval(modal + ' input[type="checkbox"]', checkbox => checkbox.checked), true);
        await save("create");
        const col = connection.db.collection("db2_records");
        const added = await col.findOne({ name });
        assert.ok(added);
        assert.equal(added.name, name);
        assert.equal(added.count, 7);
        assert.equal(added.enabled, true);
        assert.equal(added.description, "line one\nline two");
        assert.equal(added.scheduled.toISOString(), "2026-11-29T00:00:00.000Z");

        await page.waitForFunction(
          id =>
            [...document.querySelectorAll("[data-db-documents-table] tbody a")].some(a => a.textContent.includes(id)),
          {},
          added._id.toString()
        );
        await page.evaluate(
          id =>
            [...document.querySelectorAll("[data-db-documents-table] tbody a")]
              .find(a => a.textContent.includes(id))
              .click(),
          added._id.toString()
        );
        await page.$eval("[data-db-edit-document]", button => button.click());
        await page.waitForSelector(modal, { visible: true });
        assert.equal(await page.$eval(modal + " [data-db-editor-key]", x => x.value), "");
        const scope = await page.$eval(modal, x => ({
          text: x.textContent,
          snapshot: x.querySelector("details pre").textContent,
          overflow: x.scrollWidth > x.clientWidth + 1
        }));
        assert.match(scope.text, /db2_ci_browser\.db2_records/);
        assert.match(scope.snapshot, new RegExp(name));
        assert.equal(scope.overflow, false);

        await fillField(0, "enabled", "boolean", false);
        await addField();
        await page.evaluate(selector => {
          const row = document.querySelectorAll(selector + " [data-db-editor-row]")[1];
          row.querySelector("[data-db-editor-key]").value = "count";
          const operation = row.querySelector("[data-db-editor-operation]");
          operation.value = "unset";
          operation.dispatchEvent(new Event("change", { bubbles: true }));
        }, modal);
        if (lang === "en") await page.select(modal + " [data-db-editor-mode]", "json");
        await save("update");
        const changed = await col.findOne({ _id: added._id });
        assert.equal(changed.enabled, false);
        assert.equal(Object.hasOwn(changed, "count"), false);
        assert.equal(changed.description, added.description);
        assert.equal(changed.scheduled.toISOString(), added.scheduled.toISOString());
        assert.ok(await col.findOne({ password: "DB2_TOP_SECRET" }));
        await col.deleteOne({ _id: added._id });
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
