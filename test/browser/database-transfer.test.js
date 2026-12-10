"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const { sessionCookies, httpClient } = require("../helpers/core-client");
const uri = process.env.DATABASE_TRANSFER_TEST_MONGO_URI;
test(
  "database transfer browser: vi/en 320/390/1280, selected columns, upload preview/apply, cancel, XSS, API grants and CSRF",
  { skip: !uri && "requires disposable DATABASE_TRANSFER_TEST_MONGO_URI", timeout: 180000 },
  async () => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/database_transfer_ci\?/);
    await mongoose.connect(uri, { dbName: "database_transfer_ci_browser" });
    const c = mongoose.connection,
      database = c.db.databaseName;
    let browser, server;
    const oldUrl = process.env.APP_URL;
    const file = "/tmp/quangit-database-transfer-browser-fixture.json";
    try {
      await c.dropDatabase();
      await c.db
        .collection("records")
        .insertOne({ name: "<img src=x onerror=window.__xss=1>", secret: "excluded", at: new Date("2026-01-01") });
      const admin = await User.create({
        name: "Transfer Admin",
        username: "transfer_admin",
        email: "transfer@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "Transfer Reader",
        username: "transfer_reader",
        email: "reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["database.read", "database.documents.read"] },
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
      const session = await services.auth.createSession(admin, {
        get: () => "database transfer fixture",
        ip: "127.0.0.1"
      });
      const readerSession = await services.auth.createSession(reader, {
        get: () => "database transfer reader",
        ip: "127.0.0.1"
      });
      const readerClient = await httpClient(base, readerSession.token);
      assert.equal(
        (await readerClient.request("/api/admin/core/database-explorer/transfer/catalog?database=" + database)).status,
        403
      );
      const adminClient = await httpClient(base, session.token);
      const noCsrf = await fetch(base + "/api/admin/core/database-explorer/transfer/export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: Object.entries(adminClient.jar)
            .map(([k, v]) => k + "=" + v)
            .join("; ")
        },
        body: JSON.stringify({ database, selection: { records: null } })
      });
      assert.equal(noCsrf.status, 403);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--renderer-process-limit=1"]
      });
      const errors = [];
      for (const [lang, width, dark] of [
        ["vi", 1280, false],
        ["en", 390, true],
        ["vi", 320, true]
      ]) {
        const page = await browser.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width, height: 844 });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=explorer&db=" + database, { waitUntil: "networkidle0" });
        await page.waitForSelector("[data-db-explorer]");
        await page.evaluate(() => {
          [...document.querySelectorAll("button")]
            .find(x => x.textContent === App.t("database_transfer.title"))
            .click();
        });
        await page.waitForSelector("[data-database-transfer]");
        await page.evaluate(
          dark => document.documentElement.setAttribute("data-bs-theme", dark ? "dark" : "light"),
          dark
        );
        const click = key =>
          page.evaluate(key => {
            const b = [...document.querySelectorAll("[data-database-transfer] button")].find(
              x => x.textContent === App.t("database_transfer." + key)
            );
            if (!b) throw new Error("missing " + key);
            b.click();
          }, key);
        const waitForModalAnimation = () =>
          page.waitForFunction(() => {
            const popup = document.querySelector(".swal2-popup");
            return (
              popup && popup.getAnimations({ subtree: true }).every(animation => animation.playState !== "running")
            );
          });
        await click("load_export");
        await page.waitForSelector('[data-transfer-collection="records"]');
        assert.equal(
          await page.$eval("[data-database-transfer] h4", el => el.textContent.includes("database_transfer.")),
          false
        );
        await click("select_none");
        await page.click('[data-transfer-collection="records"]');
        await page.click('[data-transfer-all-fields="records"]');
        await page.click('[data-transfer-owner="records"][data-transfer-field="secret"]');
        // Observe the actual exported payload without retaining a downloaded secret-bearing file.
        const [response] = await Promise.all([
          page.waitForResponse(res => res.url().endsWith("/transfer/export") && res.request().method() === "POST"),
          (async () => {
            await click("export");
            await page.waitForSelector(".swal2-confirm", { visible: true });
            await waitForModalAnimation();
            await page.click(".swal2-confirm");
          })()
        ]);
        const exported = (await response.json()).data;
        await page.waitForSelector(".swal2-container", { hidden: true });
        assert.equal(exported.collections.length, 1);
        assert.equal(exported.collections[0].name, "records");
        assert.equal("secret" in exported.collections[0].documents[0], false);
        assert.equal(exported.collections[0].documents[0].name, "<img src=x onerror=window.__xss=1>");
        const importedName = "browser_" + width;
        exported.collections[0].name = importedName;
        await fs.writeFile(file, JSON.stringify(exported));
        await (await page.$('[data-database-transfer] input[type="file"]')).uploadFile(file);
        await page.waitForSelector('[data-transfer-collection="' + importedName + '"]');
        await page.click('[data-transfer-all-fields="' + importedName + '"]');
        await page.click('[data-transfer-owner="' + importedName + '"][data-transfer-field="_id"]');
        await click("preview");
        await page.waitForFunction(
          () =>
            !document.querySelector("[data-transfer-summary]").textContent.includes("{{") &&
            [...document.querySelectorAll("[data-database-transfer] button")].some(
              b => b.textContent === App.t("database_transfer.apply") && !b.disabled
            )
        );
        await click("apply");
        await page.waitForSelector(".swal2-input", { visible: true });
        await waitForModalAnimation();
        await page.click(".swal2-cancel");
        await page.waitForSelector(".swal2-container", { hidden: true });
        await page.waitForFunction(() =>
          [...document.querySelectorAll("[data-database-transfer] button")].some(
            b => b.textContent === App.t("database_transfer.apply") && !b.disabled
          )
        );
        assert.equal(await c.db.collection(importedName).countDocuments(), 0, "cancel writes nothing");
        const [applied] = await Promise.all([
          page.waitForResponse(res => res.url().endsWith("/transfer/apply") && res.request().method() === "POST"),
          (async () => {
            await click("apply");
            await page.waitForSelector(".swal2-input", { visible: true });
            await page.type(".swal2-input", database);
            await waitForModalAnimation();
            await page.click(".swal2-confirm");
          })()
        ]);
        assert.equal(applied.status(), 200);
        await page.waitForFunction(() =>
          document
            .querySelector("[data-transfer-summary]")
            .textContent.includes(App.t("database_transfer.imported", { documents: 1, collections: 1 }))
        );
        assert.equal(await c.db.collection(importedName).countDocuments(), 1);
        assert.equal("secret" in (await c.db.collection(importedName).findOne()), false);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
        const overflow = await page.evaluate(() =>
          [...document.querySelectorAll("body *")]
            .filter(x => x.getBoundingClientRect().right > innerWidth + 1 && x.getBoundingClientRect().width > 0)
            .slice(0, 12)
            .map(x => ({
              tag: x.tagName,
              cls: x.className,
              right: x.getBoundingClientRect().right,
              width: x.getBoundingClientRect().width
            }))
        );
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
          false,
          JSON.stringify({ width, overflow })
        );
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await fs.rm(file, { force: true });
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await c.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
