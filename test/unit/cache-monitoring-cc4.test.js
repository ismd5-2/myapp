const test = require("node:test");
const assert = require("node:assert/strict");
const { createMonitor } = require("../../services/cacheMonitoring");

const sample = (counters = {}, override = {}) => ({
  hits: 0,
  misses: 0,
  totalEntries: 0,
  hitRate: null,
  pending: 0,
  refreshing: 0,
  items: [],
  distributed: { configured: true, connected: true, ...counters },
  ...override
});

test("CC4 monitoring keeps bounded memory-only metrics, no sensitive fields", () => {
  const monitor = createMonitor({ intervalMs: 100, limit: 3 });
  const result = [
    monitor.observe(sample(), 1000),
    monitor.observe(sample({ locksAcquired: 4 }, { hits: 20 }), 1100),
    monitor.observe(sample({ locksAcquired: 10 }, { hits: 80 }), 1200),
    monitor.observe(sample({ locksAcquired: 15 }, { hits: 120 }), 1300)
  ];
  assert.equal(result.at(-1).history.length, 3);
  assert.equal(result.at(-1).latest.changes.locksAcquired, 5);
  assert.equal(result.at(-1).latest.rates.l1Hits, 400);
  assert.equal(result.at(-1).mode, "memory");
  assert.equal(JSON.stringify(result.at(-1)).includes("username"), false);
});

test("CC4 debounces frequent polls and handles counter resets without negative rates", () => {
  const monitor = createMonitor({ intervalMs: 100, limit: 10 });
  monitor.observe(sample({ locksLost: 5 }), 1000);
  assert.equal(monitor.observe(sample({ locksLost: 7 }), 1050).history.length, 1);
  const next = monitor.observe(sample({ locksLost: 1 }), 1100);
  assert.equal(next.latest.changes.locksLost, 0);
  assert.equal(next.history.length, 2);
});

test("CC4 detects Redis degraded, lock contention, refresh failures and low L1 hit rate", () => {
  const monitor = createMonitor({ intervalMs: 100, limit: 10 });
  monitor.observe(sample(), 1000);
  const result = monitor.observe(
    sample(
      { connected: false, locksAcquired: 1, locksContended: 9, locksLost: 2 },
      { hits: 1, misses: 49, items: [{ refreshTimeouts: 1, refreshErrors: 2 }] }
    ),
    2000
  );
  const codes = result.latest.alerts.map(item => item.code);
  for (const code of [
    "redis_degraded",
    "lock_lost",
    "lock_contention",
    "refresh_timeout",
    "refresh_error",
    "low_l1_hit_rate"
  ])
    assert.ok(codes.includes(code), code);
  assert.equal(result.status, "degraded");
});

test("CC4 avoids low-sample false alerts and validates bounds", () => {
  const monitor = createMonitor({ intervalMs: 100 });
  monitor.observe(sample(), 1000);
  const result = monitor.observe(sample({}, { hits: 0, misses: 2 }), 1100);
  assert.equal(
    result.latest.alerts.some(a => a.code === "low_l1_hit_rate"),
    false
  );
  assert.throws(() => createMonitor({ intervalMs: 0 }), /interval/);
  assert.throws(() => createMonitor({ limit: 99999 }), /limit/);
});

test("CC4 keeps existing read access and mounts only a read-only monitor", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const permission = require("../../services/permissionEngine");
  const root = path.resolve(__dirname, "../..");
  assert.equal(permission.forRequest({ originalUrl: "/api/admin/core/cache/monitor", method: "GET" }), "cache.read");
  const router = fs.readFileSync(path.join(root, "routers/coreAdmin.js"), "utf8");
  assert.match(router, /router\.get\("\/cache\/monitor"/);
  assert.match(router, /services\.cacheMonitoring\.snapshot\(\)/);
  const services = fs.readFileSync(path.join(root, "services/index.js"), "utf8");
  assert.match(services, /cacheMonitoring/);
  const core = fs.readFileSync(path.join(root, "admin-assets/js/core-platform-cache.js"), "utf8");
  assert.match(core, /renderAdminCacheMonitor/);
  const monitorUi = fs.readFileSync(path.join(root, "admin-assets/js/admin-cache-monitor.js"), "utf8");
  assert.match(monitorUi, /off\("cache:monitor"/);
  assert.doesNotMatch(monitorUi, /setInterval/);
  assert.match(monitorUi, /document\.hidden/);
});

test("CC4 does not carry cache keys, values, namespace data or user content in history", () => {
  const monitor = createMonitor({ intervalMs: 100 });
  const stats = sample(
    {},
    {
      items: [{ namespace: "users", staleHits: 0, refreshErrors: 1, secret: "never-serialize" }],
      secret: "private-user-data"
    }
  );
  const history = JSON.stringify(monitor.observe(stats, 123456));
  assert.equal(history.includes("private-user-data"), false);
  assert.equal(history.includes("never-serialize"), false);
  assert.equal(history.includes("users"), false);
  assert.equal(history.includes("secret"), false);
});

test("CC4 uses sampling-window L1 hit rate rather than process-lifetime rate", () => {
  const monitor = createMonitor({ intervalMs: 100 });
  monitor.observe(sample({}, { hits: 1000, misses: 100, hitRate: 90.9 }), 1000);
  const point = monitor.observe(sample({}, { hits: 1001, misses: 109, hitRate: 90.1 }), 1100).latest;
  assert.equal(point.l1HitRate, 10);
  assert.equal(point.l1LifetimeHitRate, 90.1);
  assert.equal(point.rates.l1Hits, 10);
});

test("CC4 warns on new Redis errors even while Redis reports connected", () => {
  const monitor = createMonitor({ intervalMs: 100 });
  monitor.observe(sample({ errors: 4 }), 1000);
  const result = monitor.observe(sample({ errors: 6 }), 1100);
  assert.ok(result.latest.alerts.some(a => a.code === "redis_errors" && a.value === 2));
  assert.equal(result.status, "healthy");
});

test("CC4 classifies intentional memory-only cache separately from Redis failure", () => {
  const monitor = createMonitor({ intervalMs: 100 });
  const result = monitor.observe(sample({ configured: false, connected: false }), 1000);
  assert.equal(result.status, "memory");
  assert.equal(result.latest.redisConfigured, false);
  assert.equal(
    result.latest.alerts.some(a => a.code === "redis_degraded"),
    false
  );
});

test("cache sampler runs independently of HTTP and prunes revoked/untrusted sockets", () => {
  const monitor = require("../../services/cacheMonitoring");
  const permissions = require("../../services/adminPermissions");
  const cache = require("../../services/cache");
  const old = { can: permissions.can, stats: cache.stats };
  const events = [];
  const reader = {
    connected: true,
    data: { userId: "test", adminAccessVerified: true, expiresAt: Date.now() + 60000, user: { role: "moderator" } },
    emit: (event, value) => events.push({ event, value })
  };
  let allowed = true;
  try {
    permissions.can = (_user, grant) => grant === "cache.read" && allowed;
    let reads = 0;
    cache.stats = () => {
      reads++;
      return sample();
    };
    monitor.start();
    monitor.subscribe(reader);
    monitor.sample();
    assert.equal(reads, 2);
    assert.equal(events.at(-1).event, "cache:monitor");
    assert.ok(events.at(-1).value.node.id);
    assert.throws(() => monitor.subscribe({ ...reader, data: { ...reader.data, adminAccessVerified: false } }), /./);
    const count = events.length;
    allowed = false;
    monitor.sample();
    allowed = true;
    monitor.sample();
    assert.equal(events.length, count, "revoked subscriber must explicitly subscribe again");
    monitor.subscribe(reader);
    reader.data.expiresAt = 0;
    monitor.sample();
    assert.equal(events.length, count);
    monitor.stop();
  } finally {
    permissions.can = old.can;
    cache.stats = old.stats;
    monitor.stop();
  }
});
