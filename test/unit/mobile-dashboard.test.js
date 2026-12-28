"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ejs = require("ejs");

const root = path.join(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "public/js/mobile-dashboard.js"), "utf8");

test("M2 dashboard renders accessible wallet, cart, referrals, addons and existing routes", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/mobile/home.ejs"), { t: key => key });
  for (const marker of [
    "data-mobile-dashboard",
    "data-mobile-wallet-balance",
    "data-mobile-cart-count",
    "data-mobile-referrals",
    "data-mobile-addons-list",
    "data-mobile-dashboard-retry"
  ])
    assert.ok(html.includes(marker), marker);
  for (const href of ["/wallet", "/wallet/deposits", "/affiliate", "/shop", "/shop?tab=orders", "/addons/manage"])
    assert.ok(html.includes('href="' + href + '"'), href);
  assert.ok(html.indexOf("data-user-quick-access") < html.indexOf("data-mobile-wallet-balance"));
  assert.match(html, /aria-live="polite"/);
  assert.doesNotMatch(html, /\b0\s*(?:₫|VND)\b/);
  const shell = fs.readFileSync(path.join(root, "views/themes/default/container.ejs"), "utf8");
  assert.match(shell, /\/js\/mobile-dashboard\.js/);
  assert.match(shell, /systemData\.loggedin/);
});

test("dashboard uses existing authenticated APIs and does not duplicate polling or write endpoints", () => {
  for (const endpoint of ["/api/bff/v1/web/dashboard"]) assert.ok(source.includes(endpoint), endpoint);
  assert.doesNotMatch(source, /setInterval|setTimeout|fetch\(/);
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
  const views = fs.readFileSync(path.join(root, "views/themes/default/header/notifications.ejs"), "utf8");
  assert.doesNotMatch(views, /data-mobile-notification-close/);
  const style = fs.readFileSync(path.join(root, "public/css/mobile-shell.css"), "utf8");
  assert.match(style, /data-notification-toggle/);
  assert.match(style, /mobile-notifications-layer/);
  assert.match(style, /height: 100%/);
  assert.match(style, /bottom: var\(--mobile-bottom-nav-height\)/);
  const icons = fs.readFileSync(path.join(root, "public/plugins/global/plugins.bundle.css"), "utf8");
  for (const key of ["fa-wallet", "fa-cart-shopping", "fa-bell", "fa-gear", "fa-qrcode", "fa-globe", "fa-microphone"])
    assert.ok(icons.includes("." + key + ":before"), key);
  for (const lang of ["vi", "en"]) {
    const mobile = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json"), "utf8")).mobile;
    for (const key of [
      "loading",
      "unavailable",
      "cart_items",
      "my_addons",
      "addons_empty",
      "deposit",
      "retry",
      "close"
    ])
      assert.ok(mobile[key], lang + " " + key);
  }
});

async function renderDashboard(reply) {
  const events = {};
  const elements = new Map();
  const create = () => ({
    children: [],
    textContent: "",
    hidden: false,
    isConnected: true,
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    setAttribute() {}
  });
  const list = create();
  const retry = create();
  const host = {
    isConnected: true,
    querySelector(selector) {
      if (selector === "[data-mobile-addons-list]") return list;
      if (selector === "[data-mobile-dashboard-retry]") return retry;
      if (!elements.has(selector)) elements.set(selector, create());
      return elements.get(selector);
    }
  };
  const context = {
    window: {
      addEventListener(name, cb) {
        events[name] = cb;
      }
    },
    document: {
      documentElement: { lang: "vi" },
      readyState: "complete",
      hidden: false,
      querySelector(selector) {
        return selector === "[data-mobile-dashboard]" ? host : null;
      },
      createElement: create,
      addEventListener(name, cb) {
        events[name] = cb;
      }
    },
    location: { pathname: "/app", origin: "https://quangit.pro", href: "https://quangit.pro/app" },
    URL,
    AbortController,
    Intl,
    App: {
      t(key, vars) {
        return key + (vars?.count === undefined ? "" : ":" + vars.count);
      },
      async request(url, options) {
        if (typeof reply === "function") return reply(url, options);
        if (reply[url] instanceof Error) throw reply[url];
        assert.equal(url, "/api/bff/v1/web/dashboard");
        return {
          data: Object.fromEntries(
            ["wallet", "cart", "affiliate", "addons"].map((key, i) => {
              const value = reply[["/api/wallet", "/api/shop/cart", "/api/affiliate", "/api/addons"][i]];
              const data =
                key === "cart"
                  ? { quantity: value?.items?.reduce((n, item) => n + item.quantity, 0), total: value?.total }
                  : key === "addons"
                    ? { items: value, total: value?.filter?.(item => item.userEnabled).length }
                    : value;
              return [key, value instanceof Error ? { status: "unavailable", data: null } : { status: "ok", data }];
            })
          )
        };
      }
    }
  };
  new vm.Script(source).runInNewContext(context);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { host, list, retry, elements, events, context };
}

test("M2 shows real financial figures, enabled addons only, and independent unavailable states", async () => {
  const reply = {
    "/api/wallet": { balance: 135000 },
    "/api/shop/cart": { total: 56000, items: [{ quantity: 2 }, { quantity: 1 }] },
    "/api/affiliate": { users: 4, clicks: 15 },
    "/api/addons": [
      { userEnabled: true, id: "qr", name: "Tạo QR", href: "/addons/qr", description: "QR" },
      { userEnabled: false, id: "disabled", name: "Ẩn", href: "/addons/disabled" },
      { userEnabled: true, id: "blocked", name: "Sai", href: "https://evil.test/phishing" }
    ]
  };
  const ok = await renderDashboard(reply);
  assert.match(ok.elements.get("[data-mobile-wallet-balance]").textContent, /135/);
  assert.equal(ok.elements.get("[data-mobile-cart-count]").textContent, "3");
  assert.equal(ok.elements.get("[data-mobile-referrals]").textContent, "4");
  assert.equal(ok.list.children.length, 1);
  assert.equal(ok.list.children[0].href, "/addons/qr");
  assert.match(ok.list.children[0].children[0].children[0].children[0].className, /fa-qrcode/);
  assert.equal(ok.retry.hidden, true);
  const broken = await renderDashboard({
    ...reply,
    "/api/wallet": new Error("offline"),
    "/api/addons": new Error("offline")
  });
  assert.equal(broken.elements.get("[data-mobile-wallet-balance]").textContent, "—");
  assert.equal(broken.elements.get("[data-mobile-wallet-status]").textContent, "mobile.unavailable");
  assert.equal(broken.elements.get("[data-mobile-cart-count]").textContent, "3");
  assert.equal(broken.retry.hidden, false);
});

test("N4 cancels page-owned dashboard reads and an old completion cannot unlock a newer batch", async () => {
  const pending = [];
  const dashboard = await renderDashboard(
    (url, options) => new Promise(resolve => pending.push({ url, options, resolve }))
  );
  assert.equal(pending.length, 1);
  dashboard.events["app:page-unloading"]();
  assert.ok(pending.every(request => request.options.signal.aborted));
  dashboard.events["app:page-loaded"]({ detail: { url: "/app" } });
  assert.equal(pending.length, 2);
  const finish = (requests, balance) =>
    requests.forEach(request =>
      request.resolve({
        data: {
          wallet: { status: "ok", data: { balance } },
          cart: { status: "ok", data: { quantity: 0, total: 0 } },
          affiliate: { status: "ok", data: { users: 0, clicks: 0 } },
          addons: { status: "ok", data: { items: [], total: 0 } }
        }
      })
    );
  finish(pending.slice(0, 1), 1);
  await new Promise(resolve => setImmediate(resolve));
  dashboard.events["wallet:changed"]();
  assert.equal(pending.length, 2, "stale response must not allow a duplicate batch");
  finish(pending.slice(1, 2), 2);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(dashboard.elements.get("[data-mobile-wallet-balance]").textContent, /2/);
  dashboard.events["affiliate:changed"]();
  assert.equal(pending.length, 3, "current completion releases the busy flag");
  finish(pending.slice(2), 3);
});

test("live registry snapshots refresh only the addon card and supersede earlier dashboard reads", async () => {
  const pending = [];
  const dashboard = await renderDashboard(
    (url, options) => new Promise(resolve => pending.push({ url, options, resolve }))
  );
  const changed = (catalog, onConnect = false) =>
    dashboard.events["addons:changed"]({ detail: { catalog, onConnect } });
  const item = id => ({ id, userEnabled: true, name: id, href: "/addons/" + id });
  const fresh = {
    data: [
      ...["one", "two", "three", "four"].map(item),
      { ...item("pin"), pinned: true },
      { ...item("hidden"), userEnabled: false },
      { ...item("invalid"), href: "/outside" }
    ]
  };
  const stale = Promise.withResolvers();
  const first = changed(stale.promise);
  await changed(Promise.resolve(fresh));
  stale.resolve({ data: [item("stale")] });
  await first;
  assert.equal(pending.length, 1, "registry events do not reload the BFF");
  pending[0].resolve({
    data: {
      wallet: { status: "ok", data: { balance: 135000 } },
      cart: { status: "ok", data: { quantity: 3, total: 81000 } },
      affiliate: { status: "unavailable" },
      addons: { status: "ok", data: { items: [item("older")], total: 1 } }
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(
    dashboard.list.children.map(el => el.href),
    ["/addons/pin", "/addons/one", "/addons/two", "/addons/three"]
  );
  assert.equal(dashboard.elements.get("[data-mobile-addons-status]").textContent, "mobile.addons_count:5");
  assert.equal(dashboard.elements.get("[data-mobile-cart-count]").textContent, "3");
  await changed(Promise.resolve({ data: [] }));
  assert.equal(dashboard.list.children[0].textContent, "mobile.addons_empty");
  assert.equal(dashboard.retry.hidden, false, "a failed referral card still needs retry");
  assert.equal(pending.length, 1);
  const reconnect = changed(Promise.resolve(fresh), true);
  assert.equal(pending.length, 2, "reconnect still refreshes the financial cards");
  pending[1].resolve({ data: {} });
  await reconnect;
  const late = changed(Promise.resolve(fresh));
  dashboard.events["app:page-unloading"]();
  await late;
  assert.equal(dashboard.list.children[0].textContent, "mobile.unavailable");
});
