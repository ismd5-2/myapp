"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const mobile = path.join(root, "views/themes/default/mobile/nav.ejs");
const source = fs.readFileSync(path.join(root, "public/js/mobile-shell.js"), "utf8");

test("mobile bottom nav is present only for signed-in, non-restricted sessions", async () => {
  const render = (loggedin, forcePasswordChange = false) =>
    ejs.renderFile(mobile, {
      t: key => key,
      systemData: { loggedin, dataUser: { accountControl: { forcePasswordChange } } }
    });
  const guest = await render(false);
  assert.doesNotMatch(guest, /data-mobile-bottom-nav/);
  const forced = await render(true, true);
  assert.doesNotMatch(forced, /data-mobile-bottom-nav/);
  const logged = await render(true);
  assert.match(logged, /data-mobile-bottom-nav/);
  assert.equal((logged.match(/data-mobile-tab=/g) || []).length, 4);
  assert.match(logged, /data-mobile-tab="notifications" aria-label="mobile.notifications"/);
  assert.match(logged, /href="\/addons\/manage"/);
  assert.match(logged, /href="\/app"/);
  assert.match(logged, /aria-label="mobile.navigation"/);
  assert.match(logged, /aria-haspopup="dialog"/);
});

test("mobile branding renders the configured logo, name and translated greeting", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/header/mobile.ejs"), {
    t: key => key,
    systemData: {
      loggedin: true,
      dynamicConfig: { site_logo: "/pwa/icon-192.png", site_name: "QuangIT" }
    }
  });
  assert.match(html, /mobile.welcome/);
  assert.match(html, /QuangIT/);
  assert.match(html, /mobile.more/);
  assert.match(html, /kt_app_sidebar_mobile_toggle/);
  assert.match(html, /type="button"/);
});

test("mobile bar follows AJAX navigation, profile tabs and browser history", () => {
  const events = {};
  const links = ["home", "addons", "notifications", "profile"].map(name => ({
    dataset: { mobileTab: name },
    attributes: {},
    classList: {
      items: new Set(),
      toggle(key, value) {
        if (value) this.items.add(key);
        else this.items.delete(key);
      },
      contains(key) {
        return this.items.has(key);
      }
    },
    setAttribute(key, value) {
      this.attributes[key] = value;
    },
    removeAttribute(key) {
      delete this.attributes[key];
    },
    addEventListener(name, callback) {
      this.listeners ||= {};
      this.listeners[name] = callback;
    }
  }));
  const nav = {
    dataset: {},
    querySelectorAll: () => links,
    querySelector: selector => (selector.includes("notifications") ? links[2] : null)
  };
  const bell = {
    clicked: 0,
    focused: 0,
    click() {
      this.clicked++;
    },
    focus() {
      this.focused++;
    }
  };
  const location = { origin: "https://quangit.pro", href: "https://quangit.pro/" };
  const context = {
    window: { addEventListener: (name, listener) => (events[name] = listener) },
    document: {
      querySelector: selector =>
        selector === "[data-mobile-bottom-nav]" ? nav : selector === "[data-notification-toggle]" ? bell : null
    },
    location,
    URL
  };
  new vm.Script(source).runInNewContext(context);
  const selected = () =>
    links.filter(link => link.attributes["aria-current"] === "page").map(link => link.dataset.mobileTab);
  assert.deepEqual(selected(), ["home"]);
  let stopped = false;
  links[2].listeners.click({
    stopPropagation: () => {
      stopped = true;
    }
  });
  assert.equal(stopped, true);
  assert.equal(bell.clicked, 1);
  assert.equal(bell.focused, 1);
  events["app:page-loaded"]({ detail: { url: "/app" } });
  assert.deepEqual(selected(), ["home"]);
  events["app:page-loaded"]({ detail: { url: "/addons/manage" } });
  assert.deepEqual(selected(), ["addons"]);
  events["app:page-loaded"]({ detail: { url: "/profile?tab=notifications" } });
  assert.deepEqual(selected(), ["notifications"]);
  events["app:section-loaded"]({ detail: { url: "/profile?tab=security" } });
  assert.deepEqual(selected(), ["profile"]);
  location.href = "https://quangit.pro/shop";
  events.popstate();
  assert.deepEqual(selected(), []);
  location.href = "https://quangit.pro/";
  events.popstate();
  assert.deepEqual(selected(), ["home"]);
  assert.equal(links[0].classList.contains("active"), true);
  assert.equal(links[1].classList.contains("active"), false);
});

test("authenticated app route is separate from public homepage and is protected from indexing", async () => {
  const root = path.resolve(__dirname, "../..");
  const route = fs.readFileSync(path.join(root, "routers/pages.js"), "utf8");
  const view = fs.readFileSync(path.join(root, "services/view.js"), "utf8");
  const seo = require("../../services/seoValidation");
  const headers = require("../../middleware/securityHeaders");
  const ejsHome = path.join(root, "views/themes/default/mobile/home.ejs");
  const html = await ejs.renderFile(ejsHome, { t: key => key });
  assert.ok(route.includes('"/app",'));
  assert.match(route, /middleware.pageAuth/);
  assert.ok(view.includes('!pageName.startsWith("mobile/")'));
  assert.match(html, /data-mobile-home/);
  assert.match(html, /mobile.home_title/);
  assert.match(html, /href="\/wallet"/);
  assert.equal(seo.PRIVATE.test("/app"), true);
  assert.equal(headers.isStrictScriptPath("/app"), true);
  const manifest = fs.readFileSync(path.join(root, "routers/pwa.js"), "utf8");
  assert.match(manifest, /start_url: "\/app"/);
});

test("mobile shell is loaded once and stays scoped to mobile without breaking desktop", () => {
  const container = fs.readFileSync(path.join(root, "views/themes/default/container.ejs"), "utf8");
  const css = fs.readFileSync(path.join(root, "public/css/mobile-shell.css"), "utf8");
  assert.match(container, /data-mobile-shell=/);
  assert.match(container, /include\("mobile\/nav"\)/);
  assert.match(container, /\/js\/mobile-shell\.js/);
  assert.match(container, /\/css\/mobile-shell\.css/);
  assert.match(css, /max-width: 991\.98px/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /\[data-mobile-shell="true"\]/);
  assert.match(css, /focus-visible/);
  assert.match(css, /border: 0/);
  const vi = JSON.parse(fs.readFileSync(path.join(root, "locales/vi.json"), "utf8")).mobile;
  const en = JSON.parse(fs.readFileSync(path.join(root, "locales/en.json"), "utf8")).mobile;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) assert.ok(vi[key] && en[key], key);
});
