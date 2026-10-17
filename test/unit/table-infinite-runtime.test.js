"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const scripts = fs.readFileSync(path.join(__dirname, "../../public/js/scripts.js"), "utf8");
const start = scripts.indexOf("  const TABLE_SCROLL_THRESHOLD = 0.8;");
const end = scripts.indexOf("  const localTableStates = new WeakMap();", start);
assert.ok(start > 0 && end > start);

function fixture(loadMore) {
  const elements = [];
  const observerState = { disconnected: false, observed: null };
  class FakeElement {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.style = {};
      this.isConnected = true;
      this.children = [];
      this.handlers = new Map();
      const tokens = new Set();
      this.classList = {
        add: value => tokens.add(value),
        remove: value => tokens.delete(value),
        contains: value => tokens.has(value),
        toggle: (value, on) => {
          if (on) tokens.add(value);
          else tokens.delete(value);
        }
      };
      elements.push(this);
    }
    closest(selector) {
      if (selector === "table") return this.table || (this.tagName === "TABLE" ? this : null);
      return null;
    }
    getClientRects() {
      return [this.getBoundingClientRect()];
    }
    getBoundingClientRect() {
      return this.rect || { top: 0, bottom: 100, height: 100 };
    }
    insertAdjacentElement() {}
    setAttribute() {}
    append(...items) {
      this.children.push(...items);
    }
    addEventListener(type, callback) {
      this.handlers.set(type, callback);
    }
    removeEventListener(type) {
      this.handlers.delete(type);
    }
    remove() {
      this.isConnected = false;
    }
  }
  const table = new FakeElement("table");
  table.tBodies = [{ rows: [] }];
  table.rect = { top: 25, bottom: 125, height: 100 };
  const tbody = new FakeElement("tbody");
  tbody.table = table;
  const document = {
    createElement: tag => new FakeElement(tag),
    body: new FakeElement("body"),
    documentElement: { clientHeight: 100 },
    scrollingElement: { scrollTop: 0 }
  };
  const window = {
    innerHeight: 100,
    listeners: new Map(),
    addEventListener(type, cb) {
      this.listeners.set(type, cb);
    },
    removeEventListener(type) {
      this.listeners.delete(type);
    }
  };
  class Observer {
    constructor(callback) {
      this.callback = callback;
    }
    observe(node) {
      observerState.observed = node;
    }
    disconnect() {
      observerState.disconnected = true;
    }
  }
  const source = "const localTableStates = new WeakMap();\n" + scripts.slice(start, end) + "\nreturn infiniteTable;";
  const make = new Function(
    "document",
    "window",
    "Element",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "IntersectionObserver",
    "App",
    source
  );
  const infiniteTable = make(
    document,
    window,
    FakeElement,
    () => ({ overflowY: "visible" }),
    callback => {
      callback();
      return 1;
    },
    () => {},
    Observer,
    { t: key => key }
  );
  const handle = infiniteTable({ target: tbody, hasMore: () => true, loadMore });
  const retry = elements.find(e => e.tagName === "BUTTON");
  const status = elements.find(e => e.dataset.appInfiniteStatus === "1");
  return { table, tbody, window, observerState, handle, retry, status };
}

test("80% is measured per table rather than per page", async () => {
  let calls = 0;
  const x = fixture(async () => {
    calls++;
  });
  await x.handle.check();
  assert.equal(calls, 0, "75% visible must not load");
  x.table.rect = { top: 20, bottom: 120, height: 100 };
  await x.handle.check();
  assert.equal(calls, 1, "80% visible loads one page");
  x.handle.destroy();
  assert.equal(x.observerState.disconnected, true);
  assert.equal(x.window.listeners.has("scroll"), false);
});

test("only one request in flight; failure pauses scroll and Retry resumes", async () => {
  let calls = 0;
  let release;
  const x = fixture(async () => {
    calls++;
    if (calls === 1)
      await new Promise(resolve => {
        release = resolve;
      });
    else if (calls === 2) throw Error("network");
  });
  x.table.rect = { top: 10, bottom: 110, height: 100 };
  const first = x.handle.check();
  await x.handle.check();
  assert.equal(calls, 1, "parallel scrolling must not duplicate requests");
  release();
  await first;
  await x.handle.check();
  assert.equal(calls, 2);
  assert.equal(x.retry.classList.contains("d-none"), false);
  assert.equal(x.status.classList.contains("d-none"), false);
  await x.handle.check();
  assert.equal(calls, 2, "do not retry automatically after network error");
  x.retry.handlers.get("click")();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 3, "manual retry succeeds");
  assert.equal(x.status.classList.contains("d-none"), true);
  x.handle.destroy();
});
