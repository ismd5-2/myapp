const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const native = require("../../services/addons/native");
const securityHeaders = require("../../middleware/securityHeaders");

test(
  "R5 published addon share is mobile-safe, separates drafts and keeps allowed embed CSP",
  { timeout: 90000 },
  async t => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_r5_share_browser" });
    await mongoose.connection.dropDatabase();
    const owner = { _id: new mongoose.Types.ObjectId(), name: "Public Owner", role: "admin" };
    const addon = {
      _id: "personal-profile",
      manifest: require("../../examples/addons/personal-profile/addon.json"),
      digest: "a".repeat(64),
      enabled: true,
      settings: {},
      homepage: false
    };
    const directory = path.resolve(__dirname, "../../examples/addons/personal-profile");
    const host = native.context(addon, directory);
    host.services.manager = {
      get: async () => addon,
      configure: async (id, value) => {
        addon.settings = value;
      }
    };
    // Resolve the package's own locale files from the fixture just like an installed package.
    t.mock.method(require("../../services/addons/manager"), "directory", () =>
      path.resolve(__dirname, "../../examples/addons/personal-profile")
    );
    const instance = require("../../examples/addons/personal-profile/host")(host);
    const profileService = require("../../examples/addons/personal-profile/services/profile")({
      host,
      Profile: mongoose.models["personal-profile:Profile"],
      Selection: mongoose.models["personal-profile:Homepage"]
    });
    const app = express();
    app.use(securityHeaders);
    app.use((req, res, next) => {
      req.lang = "en";
      req.t = key => key;
      next();
    });
    app.use(express.static(path.resolve(__dirname, "../../public")));
    app.use("/api/addons/personal-profile/assets", express.static(directory));
    app.use("/share/personal-profile", instance.publicPages);
    app.use((error, req, res, next) => res.status(error.statusCode || 500).send("Unavailable"));
    const server = app.listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      globalThis.configs = Object.freeze({
        site_url: base,
        setup_completed: true,
        site_theme: "light",
        analytics_enabled: false
      });
      await instance.init();
      let state = await profileService.view(owner);
      state.draft.slug = "r5-public";
      state.draft.title = "Published profile";
      state.draft.sections = [{ heading: "Public section", body: "Public text", visible: true }];
      state.draft.videos = [{ title: "Allowed video", url: "https://youtu.be/dQw4w9WgXcQ", visible: true }];
      state = await profileService.save(owner, { version: state.version, content: state.draft });
      assert.equal((await fetch(base + "/share/personal-profile/r5-public")).status, 404);
      state = await profileService.publish(owner, { version: state.version, confirm: true });
      state.draft.title = "Private draft should not leak";
      await profileService.save(owner, { version: state.version, content: state.draft });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setRequestInterception(true);
      page.on("request", request => (request.url().startsWith(base + "/") ? request.continue() : request.abort()));
      for (const width of [1440, 390]) {
        await page.setViewport({ width, height: 844 });
        const response = await page.goto(base + "/share/personal-profile/r5-public", { waitUntil: "domcontentloaded" });
        assert.ok([200, 304].includes(response.status()));
        assert.match(response.headers()["content-security-policy"], /frame-src https:\/\/www.youtube-nocookie.com/);
        assert.match(response.headers()["content-security-policy-report-only"], /script-src-attr 'none'/);
        await page.waitForSelector(".portfolio-home[data-initialized='1']");
        const content = await page.$eval("body", body => body.textContent);
        assert.match(content, /Published profile/);
        assert.doesNotMatch(content, /Private draft should not leak/);
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth + 1));
        assert.ok(await page.$('iframe[src^="https://www.youtube-nocookie.com/"]'));
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await instance.stop();
      host.release();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
