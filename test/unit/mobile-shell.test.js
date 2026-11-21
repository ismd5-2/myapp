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
  const render = (loggedin, forcePasswordChange = false, role = "user") =>
    ejs.renderFile(mobile, {
      t: key => key,
      systemData: { loggedin, dataUser: { role, accountControl: { forcePasswordChange } } }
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
  assert.match(logged, /data-mobile-nav-count="4"/);
  assert.doesNotMatch(logged, /data-mobile-tab="admin"/);
  const admin = await render(true, false, "admin");
  assert.equal((admin.match(/data-mobile-tab=/g) || []).length, 5);
  assert.match(admin, /data-mobile-nav-count="5"/);
  assert.match(admin, /href="\/admin" class="mobile-shell-tab" data-mobile-tab="admin"/);
  assert.match(admin, /ki-gear/);
  const moderator = await render(true, false, "moderator");
  assert.equal((moderator.match(/data-mobile-tab=/g) || []).length, 4);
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

test("notification tab toggles non-modal screen without disabling footer navigation", () => {
  const events = {},
    docEvents = {},
    dispatched = [];
  const links = ["home", "addons", "notifications", "profile", "admin"].map(name => ({
    dataset: { mobileTab: name },
    attributes: {},
    classList: {
      values: new Set(),
      toggle(key, on) {
        if (on) this.values.add(key);
        else this.values.delete(key);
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
    },
    focus() {
      this.focused = true;
    },
    getAttribute(key) {
      return this.attributes[key] || null;
    },
    blur() {
      this.blurred = true;
    }
  }));
  let overlay = null,
    locationOfMenu = "header",
    modalValue = null,
    headingFocused = 0;
  const heading = {
    focus() {
      headingFocused++;
    }
  };
  const menu = { querySelector: selector => selector === "[data-notification-status]" && { id: "unread-status" } };
  const inbox = {
    querySelector: name => ({ ".notification-menu": menu, "[data-notification-toggle]": {} })[name] || null,
    append(item) {
      if (item === menu) locationOfMenu = "header";
    }
  };
  const nav = {
    dataset: {},
    inert: false,
    querySelectorAll: () => links,
    querySelector: selector => (selector.includes("notifications") ? links[2] : null),
    addEventListener(name, fn) {
      this.listeners ||= {};
      this.listeners[name] = fn;
    }
  };
  const root = { inert: false };
  const classes = new Set();
  const location = { origin: "https://quangit.pro", href: "https://quangit.pro/app" };
  const doc = {
    querySelector(name) {
      return name === "[data-mobile-bottom-nav]" ? nav : name === "[data-notification-center]" ? inbox : null;
    },
    getElementById: () => root,
    createElement: () => ({
      setAttribute(name, value) {
        if (name === "aria-modal") modalValue = value;
      },
      querySelector: selector => (selector === "#mobile-notifications-heading" ? heading : null),
      append(item) {
        if (item === menu) locationOfMenu = "overlay";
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
        add(key) {
          classes.add(key);
        },
        remove(key) {
          classes.delete(key);
        }
      },
      append(layer) {
        overlay = layer;
      }
    }
  };
  const context = {
    window: {
      addEventListener(name, fn) {
        events[name] = fn;
      },
      dispatchEvent(e) {
        dispatched.push(e.type);
      },
      matchMedia: () => ({ matches: true, addEventListener() {} })
    },
    document: doc,
    location,
    URL,
    Event: class {
      constructor(type) {
        this.type = type;
      }
    }
  };
  new vm.Script(source).runInNewContext(context);
  const active = () => links.filter(x => x.attributes["aria-current"] === "page").map(x => x.dataset.mobileTab);
  assert.deepEqual(active(), ["home"]);
  assert.equal(links[2].attributes["aria-describedby"], "unread-status");
  links[2].listeners.click({ preventDefault() {} });
  assert.equal(locationOfMenu, "overlay");
  assert.equal(modalValue, "false");
  assert.equal(root.inert, true);
  assert.equal(nav.inert, false);
  assert.deepEqual(active(), ["notifications"]);
  assert.equal(links[2].attributes["aria-expanded"], "true");
  assert.equal(headingFocused, 1);
  assert.deepEqual(dispatched, ["notifications:refresh"]);
  links[2].listeners.click({ preventDefault() {} });
  assert.equal(locationOfMenu, "header");
  assert.equal(root.inert, false);
  assert.deepEqual(active(), ["home"]);
  assert.equal(links[2].attributes["aria-expanded"], "false");
  assert.equal(links[0].focused, true);
  assert.equal(links[2].focused, undefined);
  links[2].listeners.click({ preventDefault() {} });
  nav.listeners.click({ target: { closest: q => (q === "a[href]" ? {} : null) } });
  assert.equal(root.inert, false);
  events["app:page-loaded"]({ detail: { url: "/addons/manage" } });
  assert.deepEqual(active(), ["addons"]);
  assert.equal(active().length, 1);
  events["app:page-loaded"]({ detail: { url: "/admin" } });
  assert.deepEqual(active(), ["admin"]);
  events["app:page-loaded"]({ detail: { url: "/profile?tab=notifications" } });
  assert.deepEqual(active(), ["profile"]);
  events["app:section-loaded"]({ detail: { url: "/profile?tab=security" } });
  assert.deepEqual(active(), ["profile"]);
  location.href = "https://quangit.pro/app";
  events.popstate();
  assert.deepEqual(active(), ["home"]);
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
  assert.match(css, /data-mobile-nav-count="5"/);
  assert.match(css, /--mobile-bottom-nav-height/);
  assert.match(css, /#kt_app_wrapper/);
  const vi = JSON.parse(fs.readFileSync(path.join(root, "locales/vi.json"), "utf8")).mobile;
  const en = JSON.parse(fs.readFileSync(path.join(root, "locales/en.json"), "utf8")).mobile;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) assert.ok(vi[key] && en[key], key);
});
