const { AsyncLocalStorage } = require("node:async_hooks");
const { createRedisDriver } = require("./cacheRedis");
const AppError = require("./appError");

const DEFAULT_POLICY = Object.freeze({
  ttlMs: 0,
  maxEntries: 1000
});

const stores = new Map();
const policies = new Map();
const pending = new Map();
const metrics = new Map();
const rebuilders = new Map();
const remoteRebuilds = new Map();
const generations = new Map();
const remoteKeyWrites = new Map();
const remoteNamespaceWrites = new Map();
const syncContext = new AsyncLocalStorage();
const redis = createRedisDriver();

function normalizeNamespace(value) {
  const namespace = String(value || "").trim();
  if (!namespace || namespace.length > 120 || !/^[a-z0-9][a-z0-9._-]*$/i.test(namespace))
    throw new TypeError("Invalid cache namespace");
  return namespace;
}

function normalizeKey(value) {
  const key = String(value ?? "");
  if (!key || key.length > 500) throw new TypeError("Invalid cache key");
  return key;
}

function metric(namespace) {
  if (!metrics.has(namespace)) {
    metrics.set(namespace, {
      hits: 0,
      misses: 0,
      sets: 0,
      deletes: 0,
      evictions: 0,
      expirations: 0,
      clears: 0,
      invalidatedLoads: 0,
      retryExhausted: 0
    });
  }
  return metrics.get(namespace);
}

function store(namespace) {
  if (!stores.has(namespace)) stores.set(namespace, new Map());
  return stores.get(namespace);
}

function policy(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  return policies.get(namespace) || DEFAULT_POLICY;
}

function expired(entry, now = Date.now()) {
  return Boolean(entry?.expiresAt && entry.expiresAt <= now);
}

function configure(namespaceValue, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const current = policies.get(namespace) || DEFAULT_POLICY;
  const ttlMs = options.ttlMs === undefined ? current.ttlMs : Number(options.ttlMs);
  const maxEntries = options.maxEntries === undefined ? current.maxEntries : Number(options.maxEntries);
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || ttlMs > 365 * 86400000) throw new TypeError("Invalid cache ttlMs");
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000)
    throw new TypeError("Invalid cache maxEntries");
  const next = Object.freeze({ ttlMs, maxEntries });
  policies.set(namespace, next);
  metric(namespace);
  enforce(namespace);
  return next;
}

function registerRebuilder(namespaceValue, handler, priority = 100) {
  const namespace = normalizeNamespace(namespaceValue);
  if (typeof handler !== "function") throw new TypeError("Cache rebuilder must be a function");
  const rank = Number(priority);
  if (!Number.isFinite(rank)) throw new TypeError("Invalid cache rebuilder priority");
  rebuilders.set(namespace, { handler, priority: rank });
  return namespace;
}

function sweepNamespace(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const bucket = stores.get(namespace);
  if (!bucket?.size) return 0;
  const now = Date.now();
  let removed = 0;
  for (const [key, entry] of bucket) {
    if (!expired(entry, now)) continue;
    bucket.delete(key);
    metric(namespace).expirations += 1;
    removed += 1;
  }
  return removed;
}

function enforce(namespaceValue, maxEntriesValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const bucket = stores.get(namespace);
  if (!bucket?.size) return 0;
  sweepNamespace(namespace);
  const maxEntries = maxEntriesValue ?? policy(namespace).maxEntries;
  let removed = 0;
  while (bucket.size > maxEntries) {
    const oldestKey = bucket.keys().next().value;
    if (oldestKey === undefined) break;
    bucket.delete(oldestKey);
    invalidatePending(namespace, oldestKey);
    distributedWrite(() => redis.remove(namespace, oldestKey), namespace, oldestKey);
    metric(namespace).evictions += 1;
    removed += 1;
  }
  return removed;
}

function distributedWrite(work, namespace, key) {
  if (syncContext.getStore()?.remote === true) return;
  const task = Promise.resolve()
    .then(work)
    .catch(() => {});
  if (namespace) {
    const bucket = key === undefined ? remoteNamespaceWrites : remoteKeyWrites;
    const id = key === undefined ? namespace : namespace + ":" + key;
    bucket.set(id, task);
    task.finally(() => {
      if (bucket.get(id) === task) bucket.delete(id);
    });
  }
}

async function awaitRemoteWrites(namespace, key) {
  const tasks = [remoteNamespaceWrites.get(namespace), remoteKeyWrites.get(namespace + ":" + key)].filter(Boolean);
  if (tasks.length) await Promise.all(tasks);
}

// In-flight work is scoped to an individual key. An explicit write, delete, or
// remote invalidation must fence a producer that started before that change.
function invalidatePending(namespace, key) {
  const pendingKey = namespace + ":" + key;
  const flight = pending.get(pendingKey);
  if (!flight) return;
  flight.invalidated = true;
}

function invalidateNamespacePending(namespace) {
  for (const [pendingKey, flight] of pending) {
    if (pendingKey.startsWith(namespace + ":")) flight.invalidated = true;
  }
}

function writeEntry(namespace, key, value, options = {}) {
  const bucket = store(namespace);
  const config = policy(namespace);
  const ttlMs = options.ttlMs === undefined ? config.ttlMs : Number(options.ttlMs);
  const maxEntries = options.maxEntries === undefined ? config.maxEntries : Number(options.maxEntries);
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || ttlMs > 365 * 86400000) throw new TypeError("Invalid cache ttlMs");
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000)
    throw new TypeError("Invalid cache maxEntries");

  bucket.delete(key);
  const now = Date.now();
  bucket.set(key, {
    value,
    createdAt: now,
    accessedAt: now,
    expiresAt: ttlMs ? now + ttlMs : 0,
    hits: 0
  });
  metric(namespace).sets += 1;
  enforce(namespace, maxEntries);
  distributedWrite(() => redis.set(namespace, key, value, ttlMs), namespace, key);
  return value;
}

function set(namespaceValue, keyValue, value, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  invalidatePending(namespace, key);
  return writeEntry(namespace, key, value, options);
}

function get(namespaceValue, keyValue, defaultValue = undefined) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const bucket = stores.get(namespace);
  const entry = bucket?.get(key);
  const values = metric(namespace);
  if (!entry) {
    values.misses += 1;
    return defaultValue;
  }
  if (expired(entry)) {
    bucket.delete(key);
    values.expirations += 1;
    values.misses += 1;
    return defaultValue;
  }

  values.hits += 1;
  entry.hits += 1;
  entry.accessedAt = Date.now();
  bucket.delete(key);
  bucket.set(key, entry);
  return entry.value;
}

function peek(namespaceValue, keyValue, defaultValue = undefined) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const bucket = stores.get(namespace);
  const entry = bucket?.get(key);
  if (!entry) return defaultValue;
  if (expired(entry)) {
    bucket.delete(key);
    metric(namespace).expirations += 1;
    return defaultValue;
  }
  return entry.value;
}

function has(namespace, key) {
  return peek(namespace, key, undefined) !== undefined;
}

function removeLocal(namespace, key) {
  invalidatePending(namespace, key);
  return stores.get(namespace)?.delete(key) === true;
}

function invalidateNamespace(namespace) {
  generations.set(namespace, (generations.get(namespace) || 0) + 1);
  invalidateNamespacePending(namespace);
}

function remove(namespaceValue, keyValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const deleted = removeLocal(namespace, key);
  if (deleted) metric(namespace).deletes += 1;
  distributedWrite(() => redis.remove(namespace, key), namespace, key);
  return deleted;
}

function clearLocal(namespace) {
  invalidateNamespace(namespace);
  const count = stores.get(namespace)?.size || 0;
  stores.get(namespace)?.clear();
  return count;
}

function clear(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const count = clearLocal(namespace);
  metric(namespace).clears += 1;
  distributedWrite(() => redis.clear(namespace), namespace);
  return count;
}

function clearAll() {
  let count = 0;
  const namespaces = new Set([...stores.keys(), ...policies.keys()]);
  for (const pendingKey of pending.keys()) namespaces.add(pendingKey.slice(0, pendingKey.indexOf(":")));
  for (const namespace of namespaces) count += clear(namespace);
  return count;
}

function keys(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  sweepNamespace(namespace);
  return [...(stores.get(namespace)?.keys() || [])];
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Enabled only with an explicit opt-in AND the Redis feature flag. Producer
// commits use owner tokens plus namespace/key revision checks in one Lua EVAL.
async function distributedLoad(namespace, key, producer, options, stillValid) {
  const started = Date.now();
  const waitMs = Math.min(30000, Math.max(500, Number(options.distributedWaitMs) || 20000));
  const ttlMs = options.ttlMs === undefined ? policy(namespace).ttlMs : Number(options.ttlMs);

  while (Date.now() - started < waitMs) {
    if (!redis.singleflightReady()) return { value: await producer(), localOnly: true };
    let lease;
    try {
      lease = await redis.acquire(namespace, key);
    } catch (error) {
      // Redis disconnected: retain the existing in-process fail-open behavior.
      if (!redis.singleflightReady()) return { value: await producer(), localOnly: true };
      throw error;
    }
    if (!stillValid()) return { invalidated: true };

    if (lease) {
      let heartbeat;
      let lost = false;
      const leaseStartedAt = Date.now();
      try {
        const fresh = await redis.get(namespace, key);
        if (!stillValid()) return { invalidated: true };
        if (fresh.found) return { value: fresh.value, hydrateTtlMs: fresh.ttlMs };

        heartbeat = setInterval(
          () => {
            if (Date.now() - leaseStartedAt > 120000) {
              lost = true;
              clearInterval(heartbeat);
              return;
            }
            redis
              .renew(namespace, key, lease.token, lease.leaseMs)
              .then(held => {
                if (!held) lost = true;
              })
              .catch(() => {
                lost = true;
              });
          },
          Math.max(250, Math.floor(lease.leaseMs / 3))
        );
        heartbeat.unref?.();

        const value = await producer();
        if (!stillValid() || lost) return { invalidated: true };
        if (value === undefined && options.cacheUndefined !== true) return { value };
        let committed;
        try {
          committed = await redis.commit(namespace, key, lease, value, ttlMs);
        } catch (error) {
          if (!redis.singleflightReady() && stillValid()) return { value, localOnly: true };
          throw error;
        }
        if (!committed || !stillValid()) return { invalidated: true };
        return { value, committed: true };
      } finally {
        clearInterval(heartbeat);
        await redis.release(namespace, key, lease.token).catch(() => {});
      }
    }

    // Followers never invoke the database producer while an owner holds the
    // shared lock; read the finished cache value or retry after bounded jitter.
    await sleep(40 + Math.floor(Math.random() * 60));
    if (!stillValid()) return { invalidated: true };
    const cached = await redis.get(namespace, key);
    if (!stillValid()) return { invalidated: true };
    if (cached.found) return { value: cached.value, hydrateTtlMs: cached.ttlMs };
  }

  const error = new AppError(503, "errors.internal");
  error.code = "CACHE_REFRESH_BUSY";
  throw error;
}

async function remember(namespaceValue, keyValue, producer, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const cached = get(namespace, key, undefined);
  if (cached !== undefined) return cached;
  if (typeof producer !== "function") throw new TypeError("Cache producer must be a function");

  const pendingKey = namespace + ":" + key;
  if (pending.has(pendingKey)) return pending.get(pendingKey).promise;

  const flight = { invalidated: false, promise: null };
  const task = Promise.resolve()
    .then(async () => {
      // Bounded retry: a producer invalidated by an explicit write or remote
      // event must never repopulate L1/L2 with its old result.
      for (let attempt = 0; attempt < 3; attempt++) {
        flight.invalidated = false;
        const generation = generations.get(namespace) || 0;
        // Do not rehydrate a pre-invalidation Redis value: local writes and
        // invalidations are queued to Redis asynchronously by the old API.
        if (attempt > 0) {
          const current = peek(namespace, key, undefined);
          if (current !== undefined) return current;
        }
        if (attempt === 0) {
          // A synchronous local remove/clear may still be queued for Redis.
          // Wait for its L2 mutation before trusting a remote cache hit.
          await awaitRemoteWrites(namespace, key);
          if (flight.invalidated || generation !== (generations.get(namespace) || 0)) {
            metric(namespace).invalidatedLoads += 1;
            continue;
          }
        }
        if (attempt === 0 && redis.ready()) {
          const remote = await redis.get(namespace, key);
          if (flight.invalidated || generation !== (generations.get(namespace) || 0)) {
            metric(namespace).invalidatedLoads += 1;
            continue;
          }
          if (remote.found) {
            syncContext.run({ remote: true }, () =>
              writeEntry(namespace, key, remote.value, { ...options, ttlMs: remote.ttlMs })
            );
            return remote.value;
          }
        }
        const valid = () => !flight.invalidated && generation === (generations.get(namespace) || 0);
        const configuredSingleflight = redis.stats().singleflightEnabled === true;
        const loaded =
          options.distributed === true && configuredSingleflight
            ? redis.singleflightReady()
              ? await distributedLoad(namespace, key, producer, options, valid)
              : { value: await producer(), localOnly: true }
            : { value: await producer() };
        if (loaded.invalidated) {
          metric(namespace).invalidatedLoads += 1;
          continue;
        }
        if (valid()) {
          if (loaded.value !== undefined || options.cacheUndefined === true) {
            if (loaded.committed || loaded.hydrateTtlMs !== undefined || loaded.localOnly)
              syncContext.run({ remote: true }, () =>
                writeEntry(namespace, key, loaded.value, {
                  ...options,
                  ttlMs: loaded.hydrateTtlMs === undefined ? options.ttlMs : loaded.hydrateTtlMs
                })
              );
            else writeEntry(namespace, key, loaded.value, options);
          }
          return loaded.value;
        }
        metric(namespace).invalidatedLoads += 1;
        const current = peek(namespace, key, undefined);
        if (current !== undefined) return current;
      }
      metric(namespace).retryExhausted += 1;
      const error = new Error("Cache producer repeatedly invalidated");
      error.code = "CACHE_INVALIDATED";
      throw error;
    })
    .finally(() => {
      if (pending.get(pendingKey) === flight) pending.delete(pendingKey);
    });
  flight.promise = task;
  pending.set(pendingKey, flight);
  return task;
}

function sweep() {
  let removed = 0;
  for (const namespace of stores.keys()) removed += sweepNamespace(namespace);
  return removed;
}

async function rebuild(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const cleared = clear(namespace);
  const registered = rebuilders.get(namespace);
  if (registered) await registered.handler();
  return {
    namespace,
    cleared,
    reloaded: Boolean(registered)
  };
}

async function rebuildAll() {
  const cleared = clearAll();
  const reloaded = [];
  const ordered = [...rebuilders.entries()].sort(
    (left, right) => left[1].priority - right[1].priority || left[0].localeCompare(right[0])
  );
  for (const [namespace, entry] of ordered) {
    await entry.handler();
    reloaded.push(namespace);
  }
  return { cleared, reloaded };
}

function scheduleRemoteRebuild(namespace) {
  if (remoteRebuilds.has(namespace)) return remoteRebuilds.get(namespace);
  const task = new Promise(resolve => setTimeout(resolve, 25))
    .then(() =>
      syncContext.run({ remote: true }, async () => {
        const registered = rebuilders.get(namespace);
        if (registered) await registered.handler();
        else clearLocal(namespace);
      })
    )
    .catch(error => {
      try {
        require("./logger").warn("cache.redis_rebuild_failed", { namespace, error });
      } catch {}
    })
    .finally(() => remoteRebuilds.delete(namespace));
  remoteRebuilds.set(namespace, task);
  return task;
}

async function resync() {
  return syncContext.run({ remote: true }, async () => {
    for (const namespace of new Set([...stores.keys(), ...generations.keys(), ...rebuilders.keys()]))
      clearLocal(namespace);
    const ordered = [...rebuilders.entries()].sort((a, b) => a[1].priority - b[1].priority);
    for (const [, entry] of ordered) await entry.handler();
  });
}

async function onRemoteInvalidation(message) {
  if (message?.op === "resync") return resync();
  let namespace;
  try {
    namespace = normalizeNamespace(message?.namespace);
  } catch {
    return;
  }
  if (rebuilders.has(namespace)) {
    invalidateNamespace(namespace);
    await scheduleRemoteRebuild(namespace);
    return;
  }
  if (message.op === "namespace") {
    clearLocal(namespace);
    return;
  }
  if (message.op === "key") {
    let key;
    try {
      key = normalizeKey(message.key);
    } catch {
      return;
    }
    removeLocal(namespace, key);
  }
}

async function init() {
  await redis.init({ onInvalidate: onRemoteInvalidation });
  return stats();
}

async function stop() {
  await Promise.all([...remoteRebuilds.values()].map(task => task.catch(() => {})));
  remoteRebuilds.clear();
  await redis.stop();
}

async function snapshot() {
  await redis.ping();
  return stats();
}

function stats() {
  sweep();
  const namespaces = [];
  let totalEntries = 0;
  let totalHits = 0;
  let totalMisses = 0;

  for (const namespace of new Set([...stores.keys(), ...policies.keys(), ...metrics.keys()])) {
    const bucket = stores.get(namespace);
    const policyValue = policy(namespace);
    const values = metric(namespace);
    const entries = bucket?.size || 0;
    totalEntries += entries;
    totalHits += values.hits;
    totalMisses += values.misses;
    namespaces.push({
      namespace,
      entries,
      ttlMs: policyValue.ttlMs,
      maxEntries: policyValue.maxEntries,
      ...values,
      hitRate:
        values.hits + values.misses ? Math.round((values.hits / (values.hits + values.misses)) * 1000) / 10 : null
    });
  }

  namespaces.sort((a, b) => b.entries - a.entries || a.namespace.localeCompare(b.namespace));
  const distributed = redis.stats();
  return {
    driver: distributed.configured ? "redis" : "memory",
    fallback: distributed.configured && !distributed.connected,
    totalEntries,
    namespaces: namespaces.length,
    hits: totalHits,
    misses: totalMisses,
    hitRate: totalHits + totalMisses ? Math.round((totalHits / (totalHits + totalMisses)) * 1000) / 10 : null,
    pending: pending.size,
    distributed,
    items: namespaces
  };
}

module.exports = {
  DEFAULT_POLICY,
  configure,
  registerRebuilder,
  policy,
  set,
  get,
  peek,
  has,
  remove,
  clear,
  clearAll,
  keys,
  remember,
  sweep,
  rebuild,
  rebuildAll,
  resync,
  init,
  stop,
  snapshot,
  stats
};
