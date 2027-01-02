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
  const gate = deferred();
  const producer = async () => {
    calls += 1;
    await gate.promise;
    return { ok: true };
  };
  const requests = [cache.remember(namespace, "same", producer), cache.remember(namespace, "same", producer)];
  gate.resolve();
  const [first, second] = await Promise.all(requests);
  assert.equal(calls, 1);
  assert.deepEqual(first, { ok: true });
  assert.equal(first, second);
  assert.deepEqual(await cache.remember(namespace, "same", producer), { ok: true });
  assert.equal(calls, 1);
  cache.clear(namespace);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => {
    resolve = done;
  });
  return { promise, resolve };
}

test("explicit set during remember wins over the old producer", async () => {
  const namespace = ns("set-race");
  cache.configure(namespace, { ttlMs: 1000, maxEntries: 10 });
  const entered = deferred();
  const finish = deferred();
  const result = cache.remember(namespace, "key", async () => {
    entered.resolve();
    await finish.promise;
    return "obsolete";
  });
  await entered.promise;
  cache.set(namespace, "key", "current");
  finish.resolve();
  assert.equal(await result, "current");
  assert.equal(cache.peek(namespace, "key"), "current");
  assert.equal(cache.stats().items.find(item => item.namespace === namespace).invalidatedLoads, 1);
  cache.clear(namespace);
});

test("remove during remember re-runs the producer without resurrecting an old result", async () => {
  const namespace = ns("remove-race");
  cache.configure(namespace, { ttlMs: 1000, maxEntries: 10 });
  const entered = deferred();
  const finish = deferred();
  let calls = 0;
  const result = cache.remember(namespace, "key", async () => {
    calls += 1;
    if (calls === 1) {
      entered.resolve();
      await finish.promise;
      return "old";
    }
    return "fresh";
  });
  await entered.promise;
  cache.remove(namespace, "key");
  finish.resolve();
  assert.equal(await result, "fresh");
  assert.equal(cache.peek(namespace, "key"), "fresh");
  assert.equal(calls, 2);
  cache.clear(namespace);
});

test("key invalidation does not interrupt an unrelated key producer", async () => {
  const namespace = ns("key-isolation");
  cache.configure(namespace, { ttlMs: 1000, maxEntries: 10 });
  const entered = deferred();
  const finish = deferred();
  let calls = 0;
  const result = cache.remember(namespace, "second", async () => {
    calls += 1;
    entered.resolve();
    await finish.promise;
    return "second-value";
  });
  await entered.promise;
  cache.set(namespace, "first", "first-value");
  cache.remove(namespace, "first");
  finish.resolve();
  assert.equal(await result, "second-value");
  assert.equal(calls, 1);
  cache.clear(namespace);
});

test("clearAll fences a pending producer in a namespace without entries or policy", async () => {
  const namespace = ns("clearall-race");
  const entered = deferred();
  const finish = deferred();
  let calls = 0;
  const result = cache.remember(namespace, "key", async () => {
    calls += 1;
    if (calls === 1) {
      entered.resolve();
      await finish.promise;
      return "old";
    }
    return "fresh";
  });
  await entered.promise;
  cache.clearAll();
  finish.resolve();
  assert.equal(await result, "fresh");
  assert.equal(cache.peek(namespace, "key"), "fresh");
  cache.clear(namespace);
});

test("repeated invalidation is bounded and never caches a stale result", async () => {
  const namespace = ns("retry-bound");
  cache.configure(namespace, { ttlMs: 1000, maxEntries: 10 });
  let calls = 0;
  const result = cache.remember(namespace, "key", async () => {
    calls += 1;
    cache.remove(namespace, "key");
    return "obsolete";
  });
  await assert.rejects(result, error => error.code === "CACHE_INVALIDATED");
  assert.equal(calls, 3);
  assert.equal(cache.peek(namespace, "key"), undefined);
  const stats = cache.stats().items.find(item => item.namespace === namespace);
  assert.equal(stats.retryExhausted, 1);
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
  assert.match(files.users, /cache\.remember\(\s*CACHE_NAMESPACE,\s*key/);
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
  const ui = read("admin-assets/js/core-platform.js") + read("admin-assets/js/core-platform-cache.js");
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
  assert.match(ui, /window\.renderCoreCache = async/);
  assert.match(ui, /App\.t\("frontend\.core_platform\.rebuild_all"\)/);
  const rebuild = read("admin-assets/js/admin-cache-rebuild.js");
  assert.match(ui, /mountCacheRebuild/);
  assert.match(rebuild, /\/api\/admin\/core\/cache\/rebuild\/preview/);
});

test("Module Registry tracks Core Cache as a critical dependency", () => {
  const source = read("services/moduleRegistry.js");
  assert.match(source, /id: "cache", name: "Core Cache", dependencies: \[\], critical: true/);
  assert.match(source, /dependencies: \["database", "cache"\]/);
  assert.match(source, /if \(id === "cache"\)/);
  assert.match(source, /cache\.stats\(\)/);
});
