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
  assert.match(logged, /data-mobile-tab="notifications" aria-expanded="false" aria-label="mobile.notifications"/);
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

test("mobile fullscreen notification inbox reuses the existing dropdown and preserves AJAX tabs", () => {
  const events = {},
    docEvents = {},
    dispatched = [];
  const links = ["home", "addons", "notifications", "profile"].map(name => ({
    dataset: { mobileTab: name },
    attributes: {},
    classList: {
      items: new Set(),
      toggle(key, enabled) {
        if (enabled) this.items.add(key);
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
    addEventListener(name, fn) {
      this.listeners ||= {};
      this.listeners[name] = fn;
    }
  }));
  const classes = new Set();
  let overlay;
  let menuLocation = "header";
  let closedFocused = 0;
  const close = {
    listeners: {},
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    },
    focus() {
      closedFocused++;
    }
  };
  const menu = { querySelector: selector => (selector === "[data-mobile-notification-close]" ? close : null) };
  const bell = {};
  const inbox = {
    querySelector: selector =>
      ({
        ".notification-menu": menu,
        "[data-notification-toggle]": bell
      })[selector] || null,
    append(el) {
      if (el === menu) menuLocation = "header";
    }
  };
  const nav = {
    dataset: {},
    inert: false,
    querySelectorAll: () => links,
    querySelector: selector => (selector.includes("notifications") ? links[2] : null)
  };
  const appRoot = { inert: false };
  const location = { origin: "https://quangit.pro", href: "https://quangit.pro/app" };
  const document = {
    activeElement: { isConnected: true, focus() {} },
    querySelector(selector) {
      if (selector === "[data-mobile-bottom-nav]") return nav;
      if (selector === "[data-notification-center]") return inbox;
      return null;
    },
    getElementById: id => (id === "kt_app_root" ? appRoot : null),
    createElement: () => ({
      className: "",
      setAttribute() {},
      append(el) {
        if (el === menu) menuLocation = "overlay";
      },
      remove() {
        overlay = null;
      }
    }),
    addEventListener(name, fn) {
      docEvents[name] = fn;
    },
    body: {
      classList: {
        add(v) {
          classes.add(v);
        },
        remove(v) {
          classes.delete(v);
        }
      },
      append(value) {
        overlay = value;
      }
    }
  };
  const context = {
    window: {
      addEventListener: (name, fn) => (events[name] = fn),
      dispatchEvent: event => dispatched.push(event.type),
      matchMedia: () => ({ matches: true, addEventListener() {} })
    },
    document,
    location,
    URL,
    Event: class {
      constructor(type) {
        this.type = type;
      }
    }
  };
  new vm.Script(source).runInNewContext(context);
  const selected = () =>
    links.filter(link => link.attributes["aria-current"] === "page").map(link => link.dataset.mobileTab);
  assert.deepEqual(selected(), ["home"]);
  let prevented = false;
  links[2].listeners.click({
    preventDefault: () => {
      prevented = true;
    }
  });
  assert.equal(prevented, true);
  assert.equal(menuLocation, "overlay");
  assert.equal(links[2].attributes["aria-expanded"], "true");
  assert.equal(classes.has("mobile-notifications-open"), true);
  assert.equal(appRoot.inert, true);
  assert.equal(nav.inert, true);
  assert.deepEqual(selected(), ["notifications"]);
  assert.deepEqual(dispatched, ["notifications:refresh"]);
  assert.equal(closedFocused, 1);
  docEvents.keydown({ key: "Escape", preventDefault() {} });
  assert.equal(menuLocation, "header");
  assert.equal(links[2].attributes["aria-expanded"], "false");
  assert.equal(classes.has("mobile-notifications-open"), false);
  assert.equal(appRoot.inert, false);
  assert.equal(nav.inert, false);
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
  location.href = "https://quangit.pro/app";
  events.popstate();
  assert.deepEqual(selected(), ["home"]);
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
  assert.match(html, /data-mobile-dashboard/);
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
  assert.match(css, /mobile-notifications-layer/);
  const vi = JSON.parse(fs.readFileSync(path.join(root, "locales/vi.json"), "utf8")).mobile;
  const en = JSON.parse(fs.readFileSync(path.join(root, "locales/en.json"), "utf8")).mobile;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) assert.ok(vi[key] && en[key], key);
});
