"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  Addon = require("../../models/Addon"),
  User = require("../../models/User"),
  UserAddon = require("../../models/UserAddon"),
  native = require("../../services/addons/native"),
  pkg = require("../../services/addons/package");
test(
  "UI3 exact installed addon source: entry/read-only internal tab matrix",
  { timeout: 1800000, skip: !process.env.UI3_INSTALLED_INVENTORY && "captured installed source inventory required" },
  async () => {
    assert.equal(process.env.UI3_COMPLETION_MONGO_URI, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    assert.equal(process.env.ADDON_ROOT, "/tmp/ui3-completion40-addons");
    const inventory = JSON.parse(await fs.readFile(process.env.UI3_INSTALLED_INVENTORY, "utf8"));
    assert.equal(inventory.length, 18);
    await mongoose.connect(process.env.UI3_COMPLETION_MONGO_URI, { dbName: "app_ci_ui3_installed40" });
    let browser, server;
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_language: "vi"
      });
      const admin = await User.create({
        name: "UI3 Installed Admin",
        username: "ui3_installed40",
        email: "ui3-installed40@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      for (const a of inventory) {
        const dir = path.join(process.env.ADDON_ROOT, "packages", a.id, a.digest);
        for (const f of a.files)
          assert.equal(
            crypto
              .createHash("sha256")
              .update(await fs.readFile(path.join(dir, f.path)))
              .digest("hex"),
            f.sha256
          );
        const parsed = await pkg.inspect(await fs.readFile(path.join(dir, ".archive.zip")));
        assert.equal(parsed.digest, a.digest);
        await Addon.create({
          _id: a.id,
          manifest: a.manifest,
          digest: a.digest,
          enabled: true,
          access: a.access,
          settings: pkg.settings(a.manifest),
          trust: { source: "official", trusted: true, allowNative: true, contentDigest: parsed.contentDigest }
        });
        await UserAddon.create({ user: admin._id, addon: a.id, enabled: true });
      }
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 exact installed", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const results = [];
      const selected = process.env.UI3_ADDON_FILTER
        ? inventory.filter(addon => addon.id === process.env.UI3_ADDON_FILTER)
        : inventory;
      assert.ok(selected.length, "requested Addon must exist in the captured inventory");
      for (const a of selected)
        for (const lang of process.env.UI3_ADDON_PILOT ? ["vi"] : ["vi", "en"])
          for (const theme of process.env.UI3_ADDON_PILOT ? ["light"] : ["light", "dark"])
            for (const width of process.env.UI3_ADDON_PILOT ? [320] : [320, 390, 1280]) {
              require("../../middleware/rateLimit").reset();
              const page = await browser.newPage(),
                errors = [];
              page.on("pageerror", e => errors.push(e.message));
              page.on("response", response => {
                if (response.url().endsWith("/ui.js") && response.status() >= 400)
                  errors.push("ui.js HTTP " + response.status());
              });
              await page.setViewport({ width, height: 850 });
              await page.setCookie(...(await sessionCookies(base, auth.token)), {
                name: "lang",
                value: lang,
                url: base
              });
              await page.evaluateOnNewDocument(theme => {
                if (window === window.top) localStorage.setItem("data-bs-theme", theme);
              }, theme);
              const response = await page.goto(base + "/addons/" + a.id, { waitUntil: "networkidle0", timeout: 30000 });
              const status = response.status();
              const root = '[data-addon-page="' + a.id + '"]';
              if (process.env.UI3_ADDON_PILOT || ["osint", "internet-toolbox"].includes(a.id)) {
                await page.waitForFunction(() => typeof App?.request === "function");
                await page.evaluate(() => (window.ui3AddonApp = App));
                await page.evaluate(id => App.navigate("/addons/" + id + "?ui3_matrix=1"), a.id);
                await page.waitForFunction(() => location.search.includes("ui3_matrix=1"));
                await page.waitForNetworkIdle({ idleTime: 300 });
                assert.equal(
                  await page.evaluate(() => window.ui3AddonApp === App),
                  true,
                  "same-document addon fragment boot"
                );
              }
              const entry = await page.$(root);
              const tabs = await page.$$eval(
                root + " [role=tablist] button," + root + " [role=tablist] [role=tab]",
                els => els.map(e => ({ text: e.textContent.trim(), id: e.id }))
              );
              const alerts = await page.$$eval(root + " .alert-danger", els => els.map(el => el.textContent.trim()));
              const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
              const tables = await page.$$eval(root + " table", els =>
                els.map(e => ({ rows: e.tBodies[0]?.rows.length || 0, remote: e.dataset.appInfiniteRemote || null }))
              );
              const result = {
                id: a.id,
                version: a.manifest.version,
                digest: a.digest,
                lang,
                theme,
                width,
                status,
                entry: !!entry,
                overflow,
                alerts,
                errors,
                tabs: tabs.map(t => t.text),
                tables,
                tabStates: []
              };
              results.push(result);
              // Exercise only observed semantic tabs, never form submits, provider controls or destructive actions.
              for (let i = 1; i < tabs.length; i++) {
                const observed = await page.$$(root + " [role=tablist] button," + root + " [role=tablist] [role=tab]");
                const tab = observed[i];
                if (tab && (await tab.isVisible())) {
                  await tab.click();
                  await page.waitForNetworkIdle({ idleTime: 200, timeout: 6000 }).catch(() => {});
                  result.tabStates.push(
                    await page.evaluate(rootSelector => {
                      const panels = [...document.querySelectorAll(rootSelector + " [role=tabpanel]")].filter(
                        panel => !panel.hidden && getComputedStyle(panel).display !== "none"
                      );
                      return {
                        visiblePanels: panels.length,
                        tables: panels.flatMap(panel =>
                          [...panel.querySelectorAll("table")].map(table => ({
                            headers: table.tHead?.rows[0]?.cells.length || 0,
                            responsive: !!table.closest(".table-responsive")
                          }))
                        )
                      };
                    }, root)
                  );
                }
              }
              result.overflow =
                result.overflow || (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1));
              result.alerts = await page.$$eval(root + " .alert-danger", els => els.map(el => el.textContent.trim()));
              if (a.id === "osint") {
                const visibleText = await page.$eval(root, element => element.innerText);
                assert.doesNotMatch(visibleText, /\bosint\.[a-z]/i, "OSINT must render catalog translations");
              }
              assert.equal(
                result.tabStates.some(state => state.tables.some(table => !table.headers || !table.responsive)),
                false
              );
              await page.goto(base + "/profile", { waitUntil: "domcontentloaded" });
              await page.close();
              console.log(
                a.id +
                  "/" +
                  lang +
                  "/" +
                  theme +
                  "/" +
                  width +
                  " status=" +
                  status +
                  " entry=" +
                  !!entry +
                  " overflow=" +
                  overflow +
                  " errors=" +
                  errors.length
              );
            }
      await fs.writeFile("/tmp/ui3-completion40-addon-results.json", JSON.stringify(results, null, 2));
      assert.deepEqual(
        results.filter(x => x.status !== 200 || !x.entry || x.errors.length || x.overflow),
        [],
        "entry/layout failures are not acceptance; see addon-results JSON"
      );
    } finally {
      await browser?.close();
      await native.stop();
      require("../../services/jobQueue").stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      server?.closeAllConnections();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
