"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const { sessionCookies } = require("./core-client");

const uri = process.env.DB3_TEST_MONGO_URI;
const browserOptions = { timeout: 180000, skip: !uri && "requires disposable DB3_TEST_MONGO_URI" };

async function databaseBrowser(t, suffix, records) {
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37039\/db3_ci\?/);
  assert.match(suffix, /^[a-z0-9_]+$/);
  const database = "db3_ci_browser_" + suffix;
  await mongoose.connect(uri, { dbName: database, serverSelectionTimeoutMS: 10000 });
  const connection = mongoose.connection;
  const errors = [];
  const oldUrl = process.env.APP_URL;
  const oldConfigs = globalThis.configs;
  let browser, server;
  t.after(async () => {
    await browser?.close();
    services.databaseHealth.stop();
    services.realtime.close();
    server?.closeAllConnections();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await connection.dropDatabase();
    await mongoose.disconnect();
    globalThis.configs = oldConfigs;
    if (oldUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = oldUrl;
    assert.deepEqual(errors, []);
  });
  await connection.dropDatabase();
  const collection = connection.db.collection("records");
  await collection.insertMany(records);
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
  browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  async function account(username, grants) {
    const user = await User.create({
      name: username,
      username,
      email: username + "@example.invalid",
      passwordHash: "unused",
      role: grants ? "user" : "admin",
      permissions: { admin: grants || [] },
      settings: { loginAlerts: false }
    });
    const session = await services.auth.createSession(user, { get: () => "database browser test", ip: "127.0.0.1" });
    return session.token;
  }
  const admin = await account("database_admin");
  async function open({ token = admin, width = 1280, language = "vi", theme = "light" } = {}) {
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewport({ width, height: 860, isMobile: width < 500, hasTouch: width < 500 });
    await page.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: language, url: base });
    await page.goto(base + "/admin?tab=core&coreTab=explorer&db=" + database, { waitUntil: "domcontentloaded" });
    const search = '[data-db-explorer] section input[type="search"]';
    await page.waitForSelector(search);
    await page.type(search, "records");
    const row = '[data-db-collection="records"] a';
    await page.waitForSelector(row);
    await page.evaluate(mode => document.documentElement.setAttribute("data-bs-theme", mode), theme);
    await page.$eval(row, link => link.click());
    return page;
  }
  return { open, database, collection, account, base, admin };
}
async function matrix(open, verify, token) {
  for (const language of ["vi", "en"]) {
    for (const theme of ["light", "dark"]) {
      for (const width of [320, 390, 1280]) {
        const page = await open({ language, theme, width, token });
        try {
          await verify(page, { language, theme, width });
          const layout = await page.evaluate(() => ({
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
            missing:
              document.querySelector("[data-db-explorer]")?.innerText.match(/database_[a-z_]+\.[a-z_]{3,}/g) || []
          }));
          assert.ok(
            layout.width <= layout.viewport + 1,
            language + "/" + theme + "/" + width + " overflows by " + (layout.width - layout.viewport)
          );
          assert.deepEqual(layout.missing, []);
        } finally {
          await page.close();
        }
      }
    }
  }
}
module.exports = { databaseBrowser, browserOptions, matrix };
