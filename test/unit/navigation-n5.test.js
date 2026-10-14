"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(require.resolve("../../public/js/standalone-navigation.js"), "utf8");
function fixture({ layout = "standalone", app, stored = "dark", blocked = false } = {}) {
  const handlers = {},
    queued = [],
    moves = [],
    classes = new Set(),
    attrs = {};
  const media = {
    matches: false,
    addEventListener: (event, fn) => {
      handlers.media = fn;
    }
  };
  const window = {
    App: app,
    matchMedia: () => media,
    addEventListener: (event, fn) => {
      handlers[event] = fn;
    }
  };
  const document = {
    documentElement: { dataset: { bsThemeMode: "system" } },
    body: { classList: { toggle: (name, value) => (value ? classes.add(name) : classes.delete(name)) } },
    querySelector(selector) {
      return selector.includes("app-layout")
        ? { content: layout }
        : selector.includes("navigation-status")
          ? { setAttribute: (k, v) => (attrs[k] = v) }
          : null;
    },
    addEventListener: (event, fn) => {
      handlers[event] = fn;
    }
  };
  const location = {
    href: "https://example.invalid/",
    origin: "https://example.invalid",
    pathname: "/",
    search: "",
    assign: url => moves.push(["assign", url]),
    replace: url => moves.push(["replace", url])
  };
  const context = vm.createContext({
    window,
    document,
    location,
    URL,
    Object,
    localStorage: {
      getItem: () => {
        if (blocked) throw Error("blocked");
        return stored;
      }
    },
    setTimeout: () => 1,
    clearTimeout() {},
    queueMicrotask: fn => queued.push(fn)
  });
  vm.runInContext(source, context);
  return { window, document, location, media, handlers, queued, moves, classes, attrs, context };
}
test("N5 standalone adapter always performs native navigation and honors replace/query/hash", async () => {
  const f = fixture();
  assert.equal(f.window.App.navigationMode, "native");
  assert.equal(f.window.App.loadPage, f.window.App.navigate);
  assert.equal(await f.window.App.navigate("/profile?tab=security#account-section", { replace: true }), false);
  assert.deepEqual(f.moves, [["replace", "https://example.invalid/profile?tab=security#account-section"]]);
  assert.equal(f.classes.has("page-loading"), true);
  f.handlers.pageshow();
  assert.equal(f.classes.has("page-loading"), false);
  await f.window.App.loadPage("/#anchor");
  assert.equal(f.classes.has("page-loading"), false);
});
test("N5 refuses unsafe programmatic URLs and does not mask resources/downloads", async () => {
  const f = fixture();
  for (const url of ["javascript:alert(1)", "data:text/html,bad", "https://user:secret@example.invalid/"])
    assert.equal(await f.window.App.navigate(url), false);
  assert.equal(f.moves.length, 0);
  await f.window.App.navigate("/api/export");
  assert.equal(f.classes.has("page-loading"), false);
  await f.window.App.navigate("/download.pdf");
  assert.equal(f.classes.has("page-loading"), false);
});
test("N5 native anchors preserve cancellation, modifiers, new tabs and download behavior", () => {
  const f = fixture();
  const event = {
    button: 0,
    target: { closest: () => ({ href: "https://example.invalid/profile", target: "", hasAttribute: () => false }) },
    defaultPrevented: false
  };
  f.handlers.click(event);
  event.defaultPrevented = true;
  f.queued.shift()();
  assert.equal(f.classes.has("page-loading"), false);
  f.handlers.click({ ...event, ctrlKey: true });
  assert.equal(f.queued.length, 0);
  f.handlers.click({ ...event, defaultPrevented: false });
  f.queued.shift()();
  assert.equal(f.classes.has("page-loading"), true);
  assert.equal(f.moves.length, 0, "anchor feedback must not replace browser navigation");
});
test("N5 theme honors stored preference, System changes and blocked storage", () => {
  const f = fixture();
  assert.equal(f.document.documentElement.dataset.bsTheme, "dark");
  const system = fixture({ blocked: true });
  assert.equal(system.document.documentElement.dataset.bsTheme, "light");
  system.media.matches = true;
  system.handlers.media();
  assert.equal(system.document.documentElement.dataset.bsTheme, "dark");
});
test("N5 standalone bootstrap never replaces the Metronic router or registers twice", () => {
  const app = { navigate: () => true };
  const f = fixture({ layout: "metronic", app });
  assert.equal(f.window.App, app);
  assert.deepEqual(f.handlers, {});
  const standalone = fixture();
  const api = standalone.window.App.navigate;
  vm.runInContext(source, standalone.context);
  assert.equal(standalone.window.App.navigate, api);
});
