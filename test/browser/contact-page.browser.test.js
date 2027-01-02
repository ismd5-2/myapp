"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const { httpClient, sessionCookies } = require("../helpers/core-client");

test("Contact Studio edits, previews and publishes isolated bilingual source", { timeout: 110000 }, async t => {
  assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
  await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_contact_browser" });
  await mongoose.connection.dropDatabase();
  const server = createApp().listen(0, "127.0.0.1");
  const realtime = require("../../services/realtime");
  realtime.init(server);
  const original = { url: process.env.APP_URL, configs: globalThis.configs };
  let browser;
  t.after(async () => {
    await browser?.close();
    if (original.url === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = original.url;
    globalThis.configs = original.configs;
    await new Promise(resolve => realtime.io.close(resolve));
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  process.env.APP_URL = base;
  const site = {
    setup_completed: true,
    site_url: base,
    site_language: "vi",
    app_name: "Studio Demo",
    analytics_enabled: false,
    single_login_session: false,
    site_public_contact_email: "hello+contact@example.invalid"
  };
  await require("../../models/Config").create(
    Object.entries(site).map(([key, value]) => ({ key, value, type: typeof value }))
  );
  await services.config.load();
  const session = async (username, role, admin = []) => {
    const user = await require("../../models/User").create({
      name: username,
      username,
      email: username + "@example.invalid",
      passwordHash: "unused",
      role,
      permissions: { login: true, admin }
    });
    return (await services.auth.createSession(user, { get: () => "Studio contact fixture", ip: "127.0.0.1" })).token;
  };
  const owner = await session("contact_owner", "admin");
  const restricted = await session("contact_writer", "user", ["layout.write", "layout.publish"]);
  const limited = await httpClient(base, restricted);
  const root = await httpClient(base, owner);
  const api = "/api/admin/layout";
  const initial = (await root.request(api)).payload.data;
  const draft = structuredClone(initial.draft);
  draft.contact.enabled = true;
  for (const action of ["save", "preview"]) {
    const result = await limited.request(api + "/" + action, "POST", {
      draft,
      revision: initial.revision,
      slot: "contact"
    });
    assert.equal(result.status, 403);
  }
  browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const guest = await browser.newPage();
  guest.setDefaultTimeout(15000);
  await guest.setCookie({ name: "qit_cookie_consent", value: "v1_necessary", url: base });
  const live = await guest.goto(base + "/contact", { waitUntil: "load" });
  assert.equal(live.status(), 200);
  assert.equal(live.headers()["x-app-csp-scope"], "contact");
  await guest.waitForSelector("[data-contact-page]");
  assert.ok(await guest.$eval("[data-contact-script]", el => Boolean(el.nonce)));
  await guest.waitForFunction(() => window.App && !document.body.classList.contains("page-loading"));
  assert.equal(await guest.$eval(".contact-copy a", el => el.pathname + el.search), "/support/access?mode=new");
  assert.equal(
    await guest.$eval(".contact-channel[href]", el => el.pathname + el.search),
    "/support/access?mode=existing"
  );
  await guest.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async value => {
          window.copiedContact = value;
        }
      }
    });
    document.querySelector("[data-copy-email]").click();
  });
  await guest.waitForFunction(() => window.copiedContact === "hello+contact@example.invalid");
  await guest.reload({ waitUntil: "load" });
  assert.equal(await guest.$eval(".contact-email", el => el.href), "mailto:hello%2Bcontact@example.invalid");
  for (const width of [320, 390, 1280]) {
    await guest.setViewport({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      await guest.evaluate(value => {
        document.documentElement.dataset.bsTheme = value;
      }, theme);
      assert.ok(
        await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        width + "/" + theme
      );
      if (process.env.CONTACT_SCREENSHOT_DIR)
        await guest.screenshot({
          path: process.env.CONTACT_SCREENSHOT_DIR + "/" + width + "-" + theme + ".png",
          fullPage: true
        });
    }
  }
  const studio = await (await browser.createBrowserContext()).newPage();
  studio.setDefaultTimeout(20000);
  await studio.setViewport({ width: 1280, height: 900 });
  await studio.setCookie(...(await sessionCookies(base, owner)), { name: "lang", value: "vi", url: base });
  await studio.goto(base + "/admin?tab=layout&editor=contact&studioMonaco=classic", { waitUntil: "domcontentloaded" });
  await studio.waitForSelector("[data-contact-enabled]");
  assert.equal(await studio.$eval("[data-studio-page]", el => el.selectedOptions[0].textContent), "/contact");
  const click = selector => studio.$eval(selector, el => el.click());
  const shortcut = async key => {
    await studio.keyboard.down("Control");
    await studio.keyboard.press(key);
    await studio.keyboard.up("Control");
  };
  const select = key => click('[data-contact-field="' + key + '"]');
  await click("[data-contact-enabled]");
  const edits = {
    vi: "<h1>Liên hệ {{siteName}}</h1>",
    en: "<h1>Contact {{siteName}}</h1>",
    css: "[data-contact-page] h1 {color: rgb(10, 80, 90);}",
    js: 'document.querySelector("[data-contact-page]").dataset.ran = "yes";'
  };
  for (const [key, source] of Object.entries(edits)) {
    await select(key);
    await studio.$eval(
      "[data-studio-source]",
      (el, value) => {
        if (el.readOnly) throw new Error("Editor was read-only");
        el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      source
    );
  }
  await select("vi");
  const save = studio.waitForResponse(r => r.url().endsWith(api + "/save"));
  await shortcut("s");
  const saved = await save;
  assert.equal(saved.status(), 200);
  const state = (await saved.json()).data;
  for (const [key, value] of Object.entries(edits)) assert.equal(state.draft.contact[key], value);
  assert.equal((await limited.request(api + "/publish", "POST", { revision: state.revision })).status, 403);
  assert.equal(
    (await limited.request(api + "/preview", "POST", { draft: state.draft, slot: "contact", runScripts: true })).status,
    403
  );
  assert.doesNotMatch((await root.request("/contact")).payload, /dataset.ran/);
  const show = async sandbox => {
    const response = studio.waitForResponse(r => r.url().includes(api + "/preview-document/"));
    await shortcut("Enter");
    const frameUrl = (await response).url();
    await studio.waitForFunction(
      (url, value) => {
        const frame = document.querySelector("[data-studio-primary-preview]");
        return frame?.src === url && frame.getAttribute("sandbox") === value && !frame.hasAttribute("aria-busy");
      },
      {},
      frameUrl,
      sandbox
    );
    return studio.waitForFrame(f => f.url() === frameUrl);
  };
  const safe = await show("allow-same-origin");
  assert.equal(await safe.$eval("[data-contact-page] h1", el => el.textContent), "Liên hệ " + site.app_name);
  assert.equal(await safe.$("[data-contact-script]"), null);
  await select("en");
  await studio.evaluate(() => {
    const label = [...document.querySelectorAll("[data-appearance-studio] label")].find(el =>
      el.textContent.includes("Chạy JavaScript trong xem trước")
    );
    label.querySelector("input").click();
  });
  const scripted = await show("allow-scripts");
  await scripted.waitForSelector('[data-contact-page][data-ran="yes"]');
  assert.equal(await scripted.$eval("[data-contact-page] h1", el => el.textContent), "Contact " + site.app_name);
  const publish = await root.request(api + "/publish", "POST", { revision: state.revision });
  assert.equal(publish.status, 200);
  await guest.reload({ waitUntil: "load" });
  await guest.waitForSelector('[data-contact-page][data-ran="yes"]');
  assert.equal(await guest.$eval("[data-contact-page] h1", el => getComputedStyle(el).color), "rgb(10, 80, 90)");
  for (const route of ["/", "/about", "/support/contact"]) {
    const result = await root.request(route);
    assert.equal(result.status, 200);
    assert.doesNotMatch(result.payload, /data-contact-script|dataset.ran|data-contact-style/);
  }
  await guest.goto(base + "/change-language?lang=en&redirect=%2Fcontact", { waitUntil: "load" });
  assert.equal(await guest.$eval("[data-contact-page] h1", el => el.textContent), "Contact " + site.app_name);
  const restored = await root.request(api + "/restore", "POST", {
    revision: publish.payload.data.revision,
    id: publish.payload.data.history[0].id
  });
  assert.equal(restored.status, 200);
  assert.equal(restored.payload.data.draft.contact.enabled, false);
  assert.equal(restored.payload.data.published.contact.enabled, true);
});
