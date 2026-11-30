const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.resolve(__dirname, "../../admin-assets/js/admin-cache-monitor.js"), "utf8");
class Element {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.style = {};
    this.attributes = {};
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
}
const flatten = node => [node, ...node.children.flatMap(flatten)];
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness({ delayHttp = false, delayAck = false } = {}) {
  const host = new Element("main");
  const listeners = new Map(),
    docListeners = new Map(),
    watches = [],
    acks = [];
  let active = true,
    requested = 0,
    rejectOnce = false,
    complete;
  const sample = {
    node: { id: "node-one", label: "Node 1" },
    status: "healthy",
    historyLimit: 120,
    latest: {
      at: "2026-11-01T10:00:00.000Z",
      timestamp: 1000,
      redisConfigured: true,
      redisConnected: true,
      l1HitRate: 70,
      redisLatencyMs: 1.5,
      lockContentionPercent: 12,
      changes: { locksAcquired: 4 },
      alerts: []
    },
    history: [
      { at: "a", l1HitRate: 40, redisConfigured: true, redisConnected: true },
      { at: "b", l1HitRate: 70, redisConfigured: true, redisConnected: true }
    ]
  };
  const document = {
    hidden: false,
    createElement: tag => new Element(tag),
    addEventListener: (event, fn) => docListeners.set(event, fn),
    removeEventListener: event => docListeners.delete(event)
  };
  const socket = {
    connected: true,
    on: (event, fn) => listeners.set(event, fn),
    off: event => listeners.delete(event),
    emit: (event, enabled, ack) => {
      assert.equal(event, "cache:watch");
      watches.push(enabled);
      if (enabled && ack) {
        if (delayAck) acks.push(ack);
        else ack(structuredClone(sample));
      }
    }
  };
  const context = {
    window: {},
    document,
    AbortController,
    App: {
      socket,
      formatDateTime: value => value,
      t: key => key.split(".").at(-1),
      request: async (url, options) => {
        assert.equal(url, "/api/admin/core/cache/monitor");
        assert.ok(options.signal);
        requested++;
        if (rejectOnce) {
          rejectOnce = false;
          throw Error("offline");
        }
        if (delayHttp)
          return new Promise(resolve => {
            complete = value => resolve({ data: value });
          });
        return { data: structuredClone(sample) };
      }
    },
    setInterval: () => {
      throw Error("HTTP polling is prohibited");
    }
  };
  vm.runInNewContext(source, context);
  const dispose = context.window.renderAdminCacheMonitor(host, true, () => active);
  return {
    host,
    sample,
    document,
    socket,
    listeners,
    watches,
    acks,
    dispose,
    calls: () => requested,
    complete: value => complete(value),
    visibility: hidden => {
      document.hidden = hidden;
      docListeners.get("visibilitychange")?.();
    },
    push: () => {
      sample.latest.timestamp += 5000;
      listeners.get("cache:monitor")?.(structuredClone(sample));
    },
    event: event => listeners.get(event)?.(),
    disable: () => {
      active = false;
    },
    failNext: () => {
      rejectOnce = true;
    },
    docs: docListeners
  };
}

test("CC4 socket updates only its bounded monitor subtree and renders untrusted alerts as text", async () => {
  const h = harness();
  await flush();
  assert.equal(h.calls(), 1);
  assert.equal(flatten(h.host).filter(n => n.className.includes("col-6 col-lg-3")).length, 8);
  assert.ok(flatten(h.host).some(n => n.textContent === "70%"));
  assert.equal(flatten(h.host).find(n => n.attributes["aria-label"] === "cc4_history").children.length, 2);
  h.sample.latest.alerts = [{ code: "<img src=x onerror=attack()>", severity: "critical" }];
  h.sample.latest.l1HitRate = 10;
  h.sample.status = "degraded";
  h.sample.latest.redisConnected = false;
  h.push();
  assert.equal(h.calls(), 1, "socket updates must not issue another HTTP request");
  assert.ok(flatten(h.host).some(n => n.textContent === "<img src=x onerror=attack()>"));
  assert.ok(flatten(h.host).some(n => n.textContent === "10%"));
  assert.equal(h.host.children.length, 1);
  h.dispose();
  assert.equal(h.listeners.size, 0);
  assert.equal(h.docs.size, 0);
  assert.equal(h.watches.at(-1), false);
});

test("CC4 hides/unsubscribes, resumes once, reports errors and ignores late ACK after disposal", async () => {
  const h = harness({ delayAck: true });
  await flush();
  h.acks.shift()(structuredClone(h.sample));
  h.visibility(true);
  h.sample.latest.l1HitRate = 9;
  h.push();
  assert.ok(!flatten(h.host).some(n => n.textContent === "9%"));
  assert.equal(h.calls(), 1);
  assert.equal(h.watches.at(-1), false);
  h.socket.connected = false;
  h.failNext();
  h.visibility(false);
  await flush();
  assert.equal(h.calls(), 2);
  assert.ok(flatten(h.host).some(n => n.textContent === "cc4_failure"));
  h.socket.connected = true;
  h.event("connect");
  const late = h.acks.pop();
  h.dispose();
  late(structuredClone(h.sample));
  assert.ok(!flatten(h.host).some(n => n.textContent === "9%"));
});

test("CC4 keeps socket snapshot over late HTTP and never mixes nodes or old samples", async () => {
  const h = harness({ delayHttp: true });
  await flush();
  h.sample.latest.l1HitRate = 88;
  h.push();
  const old = structuredClone(h.sample);
  old.latest.l1HitRate = 1;
  old.latest.timestamp = 500;
  h.complete(old);
  await flush();
  assert.ok(flatten(h.host).some(n => n.textContent === "88%"));
  h.sample.node = { id: "node-two" };
  h.sample.latest.timestamp = 10;
  h.sample.latest.l1HitRate = 42;
  h.event("connect");
  h.listeners.get("cache:monitor")(old);
  assert.ok(flatten(h.host).some(n => n.textContent === "42%"));
  assert.ok(!flatten(h.host).some(n => n.textContent === "1%"));
  h.dispose();
});

test("CC4 memory mode is neutral and language labels use managed translations", async () => {
  const h = harness();
  await flush();
  h.sample.status = "memory";
  h.sample.latest.redisConfigured = false;
  h.sample.latest.l1HitRate = null;
  h.push();
  assert.ok(flatten(h.host).some(n => n.textContent === "cc4_memory"));
  assert.ok(!flatten(h.host).some(n => /undefined/.test(n.textContent)));
  h.dispose();
});

test("Cache monitoring distinguishes a snapshot, a lost socket and a Redis outage", async () => {
  const h = harness({ delayAck: true });
  await flush();
  assert.ok(flatten(h.host).some(n => n.textContent === "cache_snapshot"));
  assert.ok(!flatten(h.host).some(n => n.textContent === "cc4_live"));
  h.acks.shift()(structuredClone(h.sample));
  h.sample.status = "degraded";
  h.sample.latest.redisConnected = false;
  h.sample.latest.alerts = [{ code: "redis_degraded", severity: "critical" }];
  h.push();
  assert.ok(flatten(h.host).some(n => n.textContent === "cc4_live"));
  assert.ok(flatten(h.host).some(n => n.textContent === "cc4_degraded"));
  assert.ok(!flatten(h.host).some(n => n.textContent === "1.5 ms"));
  h.socket.connected = false;
  h.event("disconnect");
  assert.ok(flatten(h.host).some(n => n.textContent === "cache_realtime_disconnected"));
  h.dispose();
});
