const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const policy = require("../../services/urlBlocklist");
const { sessionCookies, httpClient } = require("../helpers/core-client");

const uri = process.env.URL_BLOCKLIST_TEST_MONGO;
const endpoint = "/api/admin/security-defense/url-blocklist";

test(
  "Admin edits and previews a URL rule with scoped access on mobile and desktop",
  {
    skip: !uri && "requires URL_BLOCKLIST_TEST_MONGO",
    timeout: 90000
  },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
    await mongoose.connect(uri, { dbName: "url_blocklist_browser_test" });
    let server, browser;
    const previousAppUrl = process.env.APP_URL;
    t.after(async () => {
      await browser?.close();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await policy.stop();
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await mongoose.connection.dropDatabase();
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "security_defense_enabled", value: false, type: "boolean" }
    ]);
    await services.config.load();
    const createUser = (name, role, grants = []) =>
      User.create({
        name,
        username: name,
        role,
        email: name + "@example.test",
        passwordHash: "fixture",
        permissions: { admin: grants },
        settings: { loginAlerts: false }
      });
    const admin = await createUser("blocklist_admin", "admin");
    const reader = await createUser("blocklist_reader", "user", ["security.read"]);
    const outsider = await createUser("blocklist_outsider", "user");
    const issue = async user =>
      (await services.auth.createSession(user, { get: () => "URL Blocklist fixture", ip: "127.0.0.1" })).token;
    const [adminToken, readerToken, outsideToken] = await Promise.all([admin, reader, outsider].map(issue));
    await policy.init();
    server = createApp().listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    process.env.APP_URL = base;
    services.realtime.init(server);
    const readOnly = await httpClient(base, readerToken);
    const outside = await httpClient(base, outsideToken);
    assert.equal((await outside.request(endpoint)).status, 403);
    assert.equal((await readOnly.request(endpoint)).status, 200);
    assert.equal(
      (await readOnly.request(endpoint + "/preview", "POST", { host: "127.0.0.1", path: "/xmlrpc.php" })).status,
      200
    );
    assert.equal((await readOnly.request(endpoint + "/rules", "POST", {})).status, 403);
    const adminCookies = await sessionCookies(base, adminToken);
    const cookie = adminCookies.map(({ name, value }) => name + "=" + value).join("; ");
    assert.equal(
      (
        await fetch(base + endpoint + "/rules", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: "{}"
        })
      ).status,
      403,
      "cookie-authenticated writes require CSRF"
    );

    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const errors = [];
    const press = (page, selector, key) =>
      page.evaluate(
        (sel, translation) => {
          const button = [...document.querySelectorAll(sel)].find(
            item => item.textContent.trim() === App.t(translation)
          );
          if (!button) throw new Error("Button missing: " + translation);
          button.click();
        },
        selector,
        key
      );

    for (const [width, theme, lang, writable] of [
      [320, "light", "vi", true],
      [390, "dark", "en", true],
      [1280, "dark", "vi", false]
    ]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width, height: 840 });
      await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
      const session = writable ? adminCookies : await sessionCookies(base, readerToken);
      await page.setCookie(...session, { name: "lang", value: lang, url: base });
      await page.goto(base + "/admin?tab=defense", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#defense-tab-blocklist");
      await page.click("#defense-tab-blocklist");
      await page.waitForFunction(() =>
        document.querySelector("#defense-pane-blocklist tbody")?.textContent.includes("/xmlrpc.php")
      );
      assert.equal(
        await page.$eval("#defense-tab-blocklist", el => el.textContent),
        lang === "vi" ? "Danh sách chặn URL" : "URL Blocklist"
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      if (width === 320) {
        await press(page, "#defense-pane-blocklist button", "url_blocklist.add");
        await page.waitForSelector(".modal.show");
        const nginxSwitch = ".modal.show .form-switch input";
        assert.equal(await page.$eval(nginxSwitch, input => input.disabled && !input.checked), true);
        const nginxChoice = ".modal.show fieldset label:nth-of-type(2) input";
        await page.click(nginxChoice);
        assert.equal(await page.$eval(nginxSwitch, input => input.checked), true);
        await page.click(nginxChoice);
        assert.equal(await page.$eval(nginxSwitch, input => input.disabled && !input.checked), true);
        await page.type(".modal.show input.form-control", "/fixture-only");
        await page.$eval(".modal.show .modal-body > label.d-block .form-check-input", field => {
          field.checked = true;
        });
        await press(page, ".modal.show button", "url_blocklist.save");
        await page.waitForFunction(() =>
          document.querySelector("#defense-pane-blocklist tbody").textContent.includes("/fixture-only")
        );
        assert.equal((await fetch(base + "/fixture-only?sample=1")).status, 403);
        await page.waitForSelector(".modal.show", { hidden: true });
      }
      if (!writable) {
        assert.equal(
          await page.evaluate(() =>
            [...document.querySelectorAll("#defense-pane-blocklist button")].some(
              button => button.textContent === App.t("url_blocklist.add")
            )
          ),
          false
        );
      }
      await press(page, "#defense-pane-blocklist button", "url_blocklist.preview");
      await page.waitForSelector(".modal.show");
      await page.type(".modal.show input.form-control", "/fixture-only?sample=1");
      await press(page, ".modal.show button", "url_blocklist.preview");
      await page.waitForFunction(() =>
        document.querySelector(".modal.show [role=status]")?.textContent.includes("HTTP 403")
      );
      await page.keyboard.press("Escape");
      await page.waitForSelector(".modal.show", { hidden: true });
      if (width === 320) {
        await press(page, "#defense-pane-blocklist button", "url_blocklist.edge_config");
        await page.waitForSelector(".modal.show");
        await press(page, ".modal.show button", "url_blocklist.preview");
        await page.waitForFunction(() =>
          [...document.querySelectorAll(".modal.show button")].some(
            button => button.textContent === App.t("url_blocklist.apply_layer", { layer: "Cloudflare" })
          )
        );
        assert.match(await page.$eval(".modal.show details pre", el => el.textContent), /URL Blocklist revision 0/);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".modal.show", { hidden: true });
      }
      if (writable) {
        await press(page, "#defense-pane-blocklist button", "url_blocklist.automation");
        await page.waitForFunction(() => !!document.querySelector(".modal.show textarea"));
        assert.equal(
          await page.evaluate(() => {
            const modal = document.querySelector(".modal.show");
            const labels = [...modal.querySelectorAll("label")];
            return (
              ["Nginx", "Cloudflare", App.t("url_blocklist.system")].every(layer =>
                labels.some(
                  label => label.textContent.trim() === layer && label.querySelector('input[type="checkbox"]')
                )
              ) &&
              labels.some(
                label =>
                  label.textContent.trim() === App.t("url_blocklist.sensitive_enabled") &&
                  !label.querySelector("input").checked
              )
            );
          }),
          true
        );
        await page.keyboard.press("Escape");
        await page.waitForSelector(".modal.show", { hidden: true });
      }
      await page.click("#defense-tab-overview");
      await page.click("#defense-tab-blocklist");
      await page.waitForFunction(() =>
        document.querySelector("#defense-pane-blocklist tbody")?.textContent.includes("/xmlrpc.php")
      );
      await context.close();
    }
    const adminClient = await httpClient(base, adminToken);
    const current = (await adminClient.request(endpoint)).payload.data.revision;
    const edgeOnly = {
      revision: current,
      rule: { host: "127.0.0.1", path: "/edge-only-fixture", layers: ["nginx"], enabled: true }
    };
    assert.equal((await adminClient.request(endpoint + "/rules", "POST", edgeOnly)).status, 409);
    assert.equal(
      (await adminClient.request(endpoint + "/rules", "POST", { ...edgeOnly, confirmedEdgeOnly: true })).status,
      200
    );
    assert.notEqual((await fetch(base + "/edge-only-fixture")).status, 403);
    const edgeDecision = await adminClient.request(endpoint + "/preview", "POST", {
      host: "127.0.0.1",
      path: "/edge-only-fixture"
    });
    assert.deepEqual(edgeDecision.payload.data.matches, ["nginx"]);
    assert.deepEqual(errors, []);
  }
);
