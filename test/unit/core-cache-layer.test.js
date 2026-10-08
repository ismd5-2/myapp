const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));
const cache = require("../../services/cache");

function ns(name) {
  return "test." + name + "." + process.pid;
}

test("cache namespace supports TTL expiry and hit/miss statistics", () => {
  const namespace = ns("ttl");
  cache.configure(namespace, { ttlMs: 100, maxEntries: 10 });
  const originalNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    cache.set(namespace, "key", "value");
    assert.equal(cache.get(namespace, "key"), "value");
    now = 1200;
    assert.equal(cache.get(namespace, "key"), undefined);
    const stats = cache.stats().items.find(item => item.namespace === namespace);
    assert.equal(stats.hits, 1);
    assert.equal(stats.misses, 1);
    assert.equal(stats.expirations, 1);
  } finally {
    Date.now = originalNow;
    cache.clear(namespace);
  }
});

test("cache namespace enforces LRU-style max entries", () => {
  const namespace = ns("lru");
  cache.configure(namespace, { ttlMs: 0, maxEntries: 2 });
  cache.set(namespace, "a", 1);
  cache.set(namespace, "b", 2);
  assert.equal(cache.get(namespace, "a"), 1);
  cache.set(namespace, "c", 3);
  assert.equal(cache.peek(namespace, "a"), 1);
  assert.equal(cache.peek(namespace, "b"), undefined);
  assert.equal(cache.peek(namespace, "c"), 3);
  const stats = cache.stats().items.find(item => item.namespace === namespace);
  assert.equal(stats.entries, 2);
  assert.equal(stats.evictions, 1);
  cache.clear(namespace);
});

test("remember coalesces concurrent producers for the same cache key", async () => {
  const namespace = ns("remember");
  cache.configure(namespace, { ttlMs: 1000, maxEntries: 10 });
  let calls = 0;
  const producer = async () => {
    calls += 1;
    await new Promise(resolve => setTimeout(resolve, 20));
    return { ok: true };
  };
  const [first, second] = await Promise.all([
    cache.remember(namespace, "same", producer),
    cache.remember(namespace, "same", producer)
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(first, { ok: true });
  assert.equal(first, second);
  assert.deepEqual(await cache.remember(namespace, "same", producer), { ok: true });
  assert.equal(calls, 1);
  cache.clear(namespace);
});

test("registered namespace rebuild clears and reloads persistent cache", async () => {
  const namespace = ns("rebuild");
  cache.configure(namespace, { ttlMs: 0, maxEntries: 10 });
  let reloads = 0;
  cache.registerRebuilder(
    namespace,
    async () => {
      reloads += 1;
      cache.set(namespace, "loaded", reloads);
    },
    999
  );
  cache.set(namespace, "old", true);
  const result = await cache.rebuild(namespace);
  assert.equal(result.reloaded, true);
  assert.equal(cache.peek(namespace, "old"), undefined);
  assert.equal(cache.peek(namespace, "loaded"), 1);
});

test("core data caches use the shared cache service instead of private Maps", () => {
  const files = {
    config: read("services/config.js"),
    users: read("services/user.js"),
    permissions: read("services/permissionEngine.js"),
    features: read("services/featureFlags.js"),
    modules: read("services/moduleRegistry.js"),
    repair: read("services/repairTools.js"),
    addonI18n: read("services/addons/i18n.js")
  };

  for (const [name, source] of Object.entries(files)) {
    assert.match(source, /require\(".*cache"\)/, name);
  }
  assert.doesNotMatch(files.users, /const cache = new Map/);
  assert.doesNotMatch(files.permissions, /roleCache = new Map/);
  assert.doesNotMatch(files.features, /const cache = new Map/);
  assert.doesNotMatch(files.modules, /let cached = null/);
  assert.doesNotMatch(files.repair, /let cached = null/);
  assert.doesNotMatch(files.addonI18n, /const cache = new Map/);

  assert.match(files.config, /cache\.registerRebuilder\(CACHE_NAMESPACE, refresh, 10\)/);
  assert.match(files.permissions, /cache\.registerRebuilder\(ROLE_CACHE, reload, 20\)/);
  assert.match(files.features, /cache\.registerRebuilder\(CACHE_NAMESPACE, reload, 30\)/);
  assert.match(files.users, /cache\.remember\(CACHE_NAMESPACE, key/);
});

test("Config keeps legacy globalThis.configs replacement compatible with Core Cache", () => {
  const config = require("../../services/config");
  const previousGlobal = globalThis.configs;
  const previousCached = cache.peek("config", "all");
  try {
    const cached = Object.freeze({ smtp_host: "cached.example" });
    const override = Object.freeze({ smtp_host: "override.example" });
    cache.set("config", "all", cached);
    globalThis.configs = override;
    assert.equal(config.get("smtp_host"), "override.example");
    assert.equal(cache.peek("config", "all"), override);
  } finally {
    if (previousCached === undefined) cache.clear("config");
    else cache.set("config", "all", previousCached);
    if (previousGlobal === undefined) delete globalThis.configs;
    else globalThis.configs = previousGlobal;
  }
});

test("repair cache rebuild delegates to the central cache layer", () => {
  const source = read("services/repairTools.js");
  assert.match(source, /cache\.rebuildAll\(\)/);
  assert.doesNotMatch(source, /permissionEngine"\)\.reload\(\)/);
  assert.doesNotMatch(source, /featureFlags"\)\.reload\(\)/);
  assert.doesNotMatch(source, /addons\/i18n"\)\.clear\(\)/);
});

test("cache management is permission-gated, audited and exposed in Core Platform", () => {
  const permissions = require("../../services/permissionEngine");
  const router = read("routers/coreAdmin.js");
  const ui = read("public/js/core-platform.js");
  const services = read("services/index.js");

  assert.ok(permissions.grants().includes("cache.read"));
  assert.ok(permissions.grants().includes("cache.write"));
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/cache", method: "GET" }), "cache.read");
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/cache/rebuild", method: "POST" }), "cache.write");
  assert.match(router, /router\.get\("\/cache"/);
  assert.match(router, /router\.post\("\/cache\/rebuild"/);
  assert.match(router, /action: "cache\.rebuild"/);
  assert.match(services, /const cache = require\("\.\/cache"\)/);
  assert.match(ui, /\["cache", App\.t\("frontend.core_platform.cache"\), "cache\.read"\]/);
  assert.match(ui, /async function renderCache/);
  assert.match(ui, /Rebuild tất cả/);
  assert.match(ui, /\/api\/admin\/core\/cache\/rebuild/);
});

test("Module Registry tracks Core Cache as a critical dependency", () => {
  const source = read("services/moduleRegistry.js");
  assert.match(source, /id: "cache", name: "Core Cache", dependencies: \[\], critical: true/);
  assert.match(source, /dependencies: \["database", "cache"\]/);
  assert.match(source, /if \(id === "cache"\)/);
  assert.match(source, /cache\.stats\(\)/);
});
