"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../public/js/scripts.js"), "utf8");
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const location = new URL("https://example.test/app");
  const assigned = [],
    requests = [],
    changes = [],
    callbacks = {};
  const target = { innerHTML: "", hasAttribute: () => true, focus() {} };
  const history = {
    state: { feature: "keep" },
    scrollRestoration: "auto",
    replaceState(state, _, href) {
      this.state = state;
      location.href = new URL(href, location).href;
    },
    pushState(state, _, href) {
      this.state = state;
      location.href = new URL(href, location).href;
      changes.push(href);
    }
  };
  location.assign = value => assigned.push(value);
  location.replace = value => assigned.push(value);
  const document = {
    querySelector(selector) {
      if (selector.includes("app-csp-scope")) return { content: "protected" };
      if (selector.includes("app-layout")) return { content: "metronic" };
      if (selector === "#kt_app_content_container" || selector.includes(" h1")) return target;
      return null;
    },
    querySelectorAll: () => [],
    getElementById: () => null,
    getElementsByName: () => [],
    addEventListener() {}
  };
  let token = 0,
    hides = 0;
  const sandbox = {
    URL,
    AbortController,
    Number,
    Set,
    Promise,
    console,
    location,
    document,
    history,
    scrollX: 0,
    scrollY: 0,
    requestAnimationFrame: fn => {
      fn();
      return 1;
    },
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options?.detail;
      }
    },
    Element: class {},
    config: {},
    App: { confirm: async () => true, t: key => key },
    schedulePageLoader: () => ++token,
    hidePageLoader: () => {
      hides++;
    },
    confirmProfileDraft: async () => true,
    showPageLoader: () => {},
    hydratePage: async () => {},
    window: {
      addEventListener: (name, fn) => {
        const previous = callbacks[name];
        callbacks[name] = (...args) => {
          previous?.(...args);
          fn(...args);
        };
      },
      dispatchEvent() {},
      scrollTo() {},
      setTimeout,
      clearTimeout
    },
    fetch: async (href, options) => {
      const pending = deferred();
      requests.push({ href, options, pending });
      return pending.promise;
    },
    setTimeout,
    clearTimeout
  };
  sandbox.window.App = sandbox.App;
  // Execute the shipping router functions without unrelated analytics/DOM bootstrap.
  const begin = source.indexOf("  const nextPaint =");
  const end = source.indexOf("  // The initial loader exists");
  let router = source.slice(begin, end);
  // Loader mechanics are exercised with real DOM by Chromium; supply its token here.
  Object.defineProperty(sandbox, "ajaxLoadToken", { get: () => token });
  const context = vm.createContext(sandbox);
  vm.runInContext(
    router +
      "\nglobalThis.router = {loadPage,navigate,canLoadPage,onPageCleanup,pageLifecycle:()=>pageLifecycleController};",
    context
  );
  return {
    context,
    ...sandbox,
    api: sandbox.router,
    assigned,
    requests,
    target,
    changes,
    hides: () => hides,
    callbacks
  };
}
function response(overrides = {}) {
  const values = {
    "content-type": "text/html; charset=utf-8",
    "x-app-csp-scope": "protected",
    "x-app-layout": "metronic",
    "x-app-page-version": "2",
    "x-app-page-mode": "fragment",
    "x-app-fragment-target": "#kt_app_content_container",
    "x-app-page-title": encodeURIComponent("Ví 🧭")
  };
  const { headers, html = "<h1>new</h1>", ...other } = overrides;
  const finalHeaders = { ...values, ...headers };
  return {
    status: 200,
    ok: true,
    redirected: false,
    url: "https://example.test/wallet",
    headers: { get: key => finalHeaders[key] ?? null, has: key => finalHeaders[key] != null },
    text: async () => html,
    ...other
  };
}
test("N3 deduplicates pending GET navigation and sends layout/scope negotiation", async () => {
  const f = fixture();
  const first = f.api.navigate("/wallet?tab=history#entry");
  const duplicate = f.api.navigate("/wallet?tab=history#entry");
  assert.equal(first, duplicate);
  await tick();
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].options.headers["X-App-From-Scope"], "protected");
  assert.equal(f.requests[0].options.headers["X-App-From-Layout"], "metronic");
  f.requests[0].pending.resolve(response());
  assert.equal(await first, true);
  assert.equal(f.document.title, "Ví 🧭");
  assert.equal(f.location.search, "?tab=history");
  assert.equal(f.location.hash, "#entry");
});
test("N3 refuses malformed contracts, documents, attachments and guarded statuses before DOM mount", async () => {
  for (const bad of [
    { headers: { "x-app-page-version": "99" } },
    { headers: { "x-app-page-mode": "document" } },
    { headers: { "x-app-layout": "standalone" } },
    { headers: { "x-app-fragment-target": "#arbitrary" } },
    { headers: { "x-app-csp-scope": "profile" } },
    { headers: { "x-app-page-version": null } },
    { headers: { "content-type": "application/json" } },
    { headers: { "content-disposition": "attachment" } },
    { html: "<!--prefix--><!doctype html><html>full</html>" },
    ...[201, 401, 403, 404, 500, 503].map(status => ({ status, ok: status < 400 }))
  ]) {
    const f = fixture(),
      navigation = f.api.navigate("/wallet");
    await tick();
    f.requests[0].pending.resolve(response(bad));
    assert.equal(await navigation, false, JSON.stringify(bad));
    assert.equal(f.target.innerHTML, "");
    assert.equal(f.changes.length, 0);
    assert.deepEqual(f.assigned, ["https://example.test/wallet"]);
    assert.equal(f.hides() > 0, Boolean(bad.headers?.["content-disposition"]));
    f.callbacks.pageshow({ persisted: false });
    assert.ok(f.hides() > 0);
  }
});
test("N3 last confirmed request wins even if aborted fetch ignores cancellation", async () => {
  const f = fixture(),
    old = f.api.navigate("/wallet");
  await tick();
  const latest = f.api.navigate("/shop");
  await tick();
  assert.equal(f.requests[0].options.signal.aborted, true);
  f.requests[1].pending.resolve(response({ html: "<h1>shop</h1>" }));
  assert.equal(await latest, true);
  f.requests[0].pending.resolve(response({ html: "<h1>STALE</h1>" }));
  assert.equal(await old, false);
  assert.equal(f.target.innerHTML, "<h1>shop</h1>");
});
test("N3 ignores stale confirmation and cancelled navigation preserves the current page", async () => {
  const f = fixture(),
    confirms = [deferred(), deferred()];
  let count = 0;
  f.App.confirm = () => confirms[count++].promise;
  // The shipping draft guard calls App.confirm only when the form changed.
  f.document.querySelector = selector =>
    selector === "[data-profile-form]"
      ? { elements: { name: { value: "changed" } }, dataset: { originalName: "original" } }
      : selector.includes("app-csp-scope")
        ? { content: "protected" }
        : selector.includes("app-layout")
          ? { content: "metronic" }
          : f.target;
  const first = f.api.navigate("/wallet"),
    last = f.api.navigate("/shop");
  confirms[1].resolve(false);
  assert.equal(await last, false);
  confirms[0].resolve(true);
  assert.equal(await first, false);
  assert.equal(f.requests.length, 0);
  assert.equal(f.location.pathname, "/app");
});
test("N3 cleanup runs once before replacement and aborts old page listeners", async () => {
  const f = fixture(),
    lifecycle = f.api.pageLifecycle();
  let cleaned = 0,
    removed = 0;
  f.api.onPageCleanup(() => {
    assert.equal(f.target.innerHTML, "");
    cleaned++;
  });
  const unregister = f.api.onPageCleanup(() => removed++);
  unregister();
  const navigation = f.api.navigate("/wallet");
  await tick();
  f.requests[0].pending.resolve(response());
  assert.equal(await navigation, true);
  assert.equal(cleaned, 1);
  assert.equal(removed, 0);
  assert.equal(lifecycle.signal.aborted, true);
  assert.equal(f.api.pageLifecycle().signal.aborted, false);
});
test("N3 native policy covers cookie redirects, API roots, setup and PWA assets", () => {
  const f = fixture();
  for (const url of [
    "/r/code",
    "/api",
    "/api/x",
    "/auth/login",
    "/setup",
    "/pwa/icon",
    "/custom/custom.js",
    "/login",
    "https://outside.test/"
  ]) {
    assert.equal(f.api.canLoadPage(url), false, url);
  }
  assert.equal(f.api.canLoadPage("/wallet?q=1#entry"), true);
});

test("N3 waits for active hydration before replacing DOM, then discards its stale completion", async () => {
  const f = fixture(),
    gate = deferred();
  let calls = 0;
  f.context.hydratePage = async () => {
    if (++calls === 1) await gate.promise;
  };
  // The VM global resolves this function dynamically.
  const old = f.api.navigate("/wallet");
  await tick();
  f.requests[0].pending.resolve(response({ html: "<h1>old DOM</h1>" }));
  await tick();
  assert.equal(f.target.innerHTML, "<h1>old DOM</h1>");
  const latest = f.api.navigate("/shop");
  await tick();
  f.requests[1].pending.resolve(response({ html: "<h1>latest DOM</h1>" }));
  await tick();
  assert.equal(f.target.innerHTML, "<h1>old DOM</h1>");
  gate.resolve();
  assert.equal(await old, false);
  assert.equal(await latest, true);
  assert.equal(f.target.innerHTML, "<h1>latest DOM</h1>");
});

test("N7 rejects unsafe native destinations and never fetches resources/OAuth/external links", async () => {
  const f = fixture();
  for (const url of ["javascript:alert(1)", "data:text/html,bad", "https://user:secret@example.test/app"]) {
    assert.equal(await f.api.navigate(url, { native: true }), false);
  }
  assert.equal(f.assigned.length, 0);
  for (const url of ["/api/export", "/download/a.zip", "/auth/google", "https://elsewhere.test/"]) {
    assert.equal(await f.api.navigate(url), false);
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.assigned.length, 4);
});
test("N7 native commands respect cancellation and a newer confirmation wins", async () => {
  const f = fixture();
  f.context.confirmProfileDraft = async () => false;
  assert.equal(await f.api.navigate("/profile", { native: true }), false);
  assert.equal(f.assigned.length, 0);
  const old = deferred(),
    latest = deferred();
  let count = 0;
  f.context.confirmProfileDraft = () => (++count === 1 ? old.promise : latest.promise);
  const first = f.api.navigate("/profile", { native: true });
  const second = f.api.navigate("/addons/manage", { native: true, replace: true });
  latest.resolve(true);
  await second;
  old.resolve(true);
  await first;
  assert.deepEqual(f.assigned, ["https://example.test/addons/manage"]);
  assert.equal(f.requests.length, 0);
});

test("N7 DOM meta tampering cannot promote a different scope into the active document", async () => {
  const f = fixture(),
    original = f.document.querySelector;
  f.document.querySelector = selector =>
    selector.includes("app-csp-scope") ? { content: "appearance" } : original(selector);
  const navigation = f.api.navigate("/addons/manage");
  await tick();
  assert.equal(f.requests[0].options.headers["X-App-From-Scope"], "protected");
  f.requests[0].pending.resolve(response({ headers: { "x-app-csp-scope": "appearance" }, html: "<h1>forged</h1>" }));
  assert.equal(await navigation, false);
  assert.equal(f.target.innerHTML, "");
});

test("N3 coalesces continuous scrolling and keeps the final position and feature state", () => {
  const f = fixture();
  const pending = new Set();
  f.window.setTimeout = fn => {
    pending.add(fn);
    return fn;
  };
  f.window.clearTimeout = fn => pending.delete(fn);
  const original = f.history.state;
  for (let y = 1; y <= 120; y++) {
    f.context.scrollY = y;
    f.callbacks.scroll();
  }
  assert.equal(f.history.state, original);
  assert.equal(pending.size, 1);
  [...pending][0]();
  assert.equal(pending.size, 0);
  assert.deepEqual([...f.history.state.appNavigation.scroll], [0, 120]);
  assert.equal(f.history.state.feature, "keep");
  const saved = f.history.state;
  f.callbacks.scroll();
  f.callbacks.pagehide();
  assert.equal(f.history.state, saved);
  assert.equal(pending.size, 0);
  f.context.scrollY = 270;
  f.callbacks.scroll();
  f.callbacks.pagehide();
  assert.equal(f.history.state.appNavigation.scroll[1], 270);
});

test("N3 saves pending scroll before an AJAX push and discards pending writes on history traversal", async () => {
  const f = fixture();
  const writes = [];
  const replace = f.history.replaceState.bind(f.history);
  f.history.replaceState = (state, title, href) => {
    writes.push([href, state.appNavigation.scroll[1]]);
    replace(state, title, href);
  };
  f.context.scrollY = 405;
  f.callbacks.scroll();
  const next = f.api.navigate("/wallet");
  await tick();
  f.requests[0].pending.resolve(response());
  assert.equal(await next, true);
  f.callbacks.pagehide();
  assert.deepEqual(writes, [["https://example.test/app", 405]]);
  f.context.scrollY = 700;
  f.callbacks.scroll();
  f.callbacks.popstate();
  f.callbacks.pagehide();
  assert.equal(writes.length, 1);
});
