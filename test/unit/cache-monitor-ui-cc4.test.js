const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(__dirname, "../../public/js/admin-cache-monitor.js"), "utf8");
class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.style = {};
    this.attributes = {};
    this.title = "";
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = [...items];
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
}
const flatten = node => [node, ...node.children.flatMap(flatten)];
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness() {
  const host = new FakeElement("main");
  const document = { hidden: false, createElement: tag => new FakeElement(tag) };
  let active = true;
  let requested = 0;
  let timer;
  let cleared = false;
  let rejectOnce = false;
  const sample = {
    status: "healthy",
    historyLimit: 120,
    latest: {
      at: "2026-11-01T10:00:00.000Z",
      redisConnected: true,
      l1HitRate: 70,
      redisLatencyMs: 1.5,
      lockContentionPercent: 12,
      changes: { locksAcquired: 4, refreshes: 2, refreshErrors: 0, locksLost: 0 },
      alerts: []
    },
    history: [
      { at: "2026-11-01T09:59:55.000Z", l1HitRate: 40, redisConnected: true },
      { at: "2026-11-01T10:00:00.000Z", l1HitRate: 70, redisConnected: true }
    ]
  };
  const sandbox = {
    window: {},
    document,
    App: {
      t: key => key.slice(key.lastIndexOf(".") + 1),
      request: async url => {
        assert.equal(url, "/api/admin/core/cache/monitor");
        requested++;
        if (rejectOnce) {
          rejectOnce = false;
          throw new Error("network down");
        }
        return { data: sample };
      }
    },
    setInterval: (fn, ms) => {
      assert.equal(ms, 5000);
      timer = fn;
      return 42;
    },
    clearInterval: id => {
      assert.equal(id, 42);
      cleared = true;
    }
  };
  vm.runInNewContext(source, sandbox, { filename: "admin-cache-monitor.js" });
  const dispose = sandbox.window.renderAdminCacheMonitor(host, true, () => active);
  return {
    host,
    sample,
    document,
    dispose,
    tick: () => timer(),
    calls: () => requested,
    cleared: () => cleared,
    disable: () => {
      active = false;
    },
    failNext: () => {
      rejectOnce = true;
    }
  };
}

test("CC4 responsive UI updates only its monitor subtree, draws bounded trend, and sanitizes alert text", async () => {
  const h = harness();
  await flush();
  assert.equal(h.calls(), 1);
  const nodes = flatten(h.host);
  const cards = nodes.filter(n => n.className.includes("col-6 col-lg-3"));
  assert.equal(cards.length, 8);
  assert.ok(nodes.some(n => n.textContent === "70%"));
  const bars = nodes.find(n => n.attributes["aria-label"] === "cc4_history");
  assert.equal(bars.children.length, 2);

  const untrusted = "<img src=x onerror=attack()>";
  h.sample.status = "degraded";
  h.sample.latest.redisConnected = false;
  h.sample.latest.l1HitRate = 10;
  h.sample.latest.alerts = [{ code: untrusted, severity: "critical" }];
  await h.tick();
  await flush();
  assert.equal(h.calls(), 2);
  const updated = flatten(h.host);
  assert.ok(updated.some(n => n.textContent === untrusted));
  assert.ok(updated.some(n => n.textContent === "10%"));
  assert.equal(h.host.children.length, 1);
  assert.ok(updated.some(n => n.className.includes("badge-light-danger")));
  h.dispose();
  assert.equal(h.cleared(), true);
});

test("CC4 stops requests on hidden tab, unmounted page, disposal and handles request errors", async () => {
  const h = harness();
  await flush();
  h.document.hidden = true;
  await h.tick();
  assert.equal(h.calls(), 1);
  h.document.hidden = false;
  h.failNext();
  await h.tick();
  await flush();
  assert.equal(h.calls(), 2);
  assert.ok(flatten(h.host).some(n => n.textContent === "cc4_failure"));
  h.disable();
  await h.tick();
  assert.equal(h.calls(), 2);
  h.dispose();
  await h.tick();
  assert.equal(h.calls(), 2);
  assert.equal(h.cleared(), true);
});

test("CC4 shows neutral memory-only state rather than a false Redis outage", async () => {
  const h = harness();
  await flush();
  h.sample.status = "memory";
  h.sample.latest.redisConfigured = false;
  h.sample.latest.redisConnected = false;
  h.sample.history = [{ at: "2026-11-01T10:00:00Z", l1HitRate: 60, redisConfigured: false, redisConnected: false }];
  await h.tick();
  await flush();
  const nodes = flatten(h.host);
  assert.ok(nodes.some(n => n.textContent === "cc4_memory"));
  assert.ok(nodes.some(n => n.className.includes("badge-light-secondary")));
  assert.ok(nodes.some(n => n.className === "bg-secondary"));
  h.dispose();
});
