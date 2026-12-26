const { AsyncLocalStorage } = require("node:async_hooks");
const { createRedisDriver } = require("./cacheRedis");
const AppError = require("./appError");

const DEFAULT_POLICY = Object.freeze({
  ttlMs: 0,
  maxEntries: 1000,
  jitterPct: 0,
  staleMs: 0,
  maxRefreshes: 2,
  refreshTimeoutMs: 8000
});

const stores = new Map();
const policies = new Map();
const pending = new Map();
const refreshes = new Map();
const refreshCounts = new Map();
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
      retryExhausted: 0,
      staleHits: 0,
      refreshes: 0,
      refreshErrors: 0,
      refreshTimeouts: 0,
      refreshSkipped: 0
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

function stale(entry, now = Date.now()) {
  return Boolean(entry?.softExpiresAt && entry.softExpiresAt <= now && !expired(entry, now));
}

function freshness(namespace, options = {}) {
  const config = policy(namespace);
  const base = options.ttlMs === undefined ? config.ttlMs : Number(options.ttlMs);
  if (!Number.isFinite(base) || base < 0 || base > 365 * 86400000) throw new TypeError("Invalid cache ttlMs");
  if (config.staleMs && base === 0) throw new TypeError("SWR requires a finite hard TTL");
  if (options.hydrate === true) {
    return { softMs: config.staleMs ? Math.max(0, base - config.staleMs) : base, hardMs: base };
  }
  // Jitter only shortens lifetime, preventing simultaneous expiry without
  // serving entries longer than the configured soft TTL.
  const softMs = base > 0 ? Math.max(1, Math.round(base * (1 - Math.random() * config.jitterPct))) : 0;
  return { softMs, hardMs: softMs ? softMs + config.staleMs : 0 };
}

function configure(namespaceValue, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const current = policies.get(namespace) || DEFAULT_POLICY;
  const ttlMs = options.ttlMs === undefined ? current.ttlMs : Number(options.ttlMs);
  const maxEntries = options.maxEntries === undefined ? current.maxEntries : Number(options.maxEntries);
  const jitterPct = options.jitterPct === undefined ? current.jitterPct : Number(options.jitterPct);
  const staleMs = options.staleMs === undefined ? current.staleMs : Number(options.staleMs);
  const maxRefreshes = options.maxRefreshes === undefined ? current.maxRefreshes : Number(options.maxRefreshes);
  const refreshTimeoutMs =
    options.refreshTimeoutMs === undefined ? current.refreshTimeoutMs : Number(options.refreshTimeoutMs);
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || ttlMs > 365 * 86400000) throw new TypeError("Invalid cache ttlMs");
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000)
    throw new TypeError("Invalid cache maxEntries");
  if (!Number.isFinite(jitterPct) || jitterPct < 0 || jitterPct > 0.5) throw new TypeError("Invalid cache jitterPct");
  if (!Number.isInteger(staleMs) || staleMs < 0 || staleMs > 3600000 || (staleMs && ttlMs === 0))
    throw new TypeError("Invalid cache staleMs");
  // SWR only for explicitly designated public namespaces: never for users,
  // auth, permissions, payment, wallets, config or other mutable private data.
  if (staleMs && !/^public\.[a-z0-9._-]+$/i.test(namespace))
    throw new TypeError("SWR is allowed only for public.* namespaces");
  if (!Number.isInteger(maxRefreshes) || maxRefreshes < 1 || maxRefreshes > 16)
    throw new TypeError("Invalid cache maxRefreshes");
  if (!Number.isInteger(refreshTimeoutMs) || refreshTimeoutMs < 100 || refreshTimeoutMs > 60000)
    throw new TypeError("Invalid cache refreshTimeoutMs");
  const next = Object.freeze({ ttlMs, maxEntries, jitterPct, staleMs, maxRefreshes, refreshTimeoutMs });
  if (staleMs && !current.staleMs && stores.get(namespace)?.size) clear(namespace);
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
  if (syncContext.getStore()?.remote === true) return Promise.resolve();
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
  return task;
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
  const { softMs, hardMs } = freshness(namespace, options);
  const maxEntries = options.maxEntries === undefined ? config.maxEntries : Number(options.maxEntries);
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000)
    throw new TypeError("Invalid cache maxEntries");

  bucket.delete(key);
  const now = Date.now();
  bucket.set(key, {
    value,
    createdAt: now,
    accessedAt: now,
    expiresAt: hardMs ? now + hardMs : 0,
    softExpiresAt: softMs ? now + softMs : config.staleMs ? now : 0,
    hits: 0
  });
  metric(namespace).sets += 1;
  enforce(namespace, maxEntries);
  distributedWrite(() => redis.set(namespace, key, value, hardMs), namespace, key);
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

  if (stale(entry)) {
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
  if (stale(entry)) return defaultValue;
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

function clearWithPropagation(namespaceValue, report = false) {
  const namespace = normalizeNamespace(namespaceValue);
  const count = clearLocal(namespace);
  metric(namespace).clears += 1;
  const propagation = distributedWrite(() => redis.clear(namespace, report), namespace);
  return { count, propagation };
}

function clear(namespaceValue) {
  return clearWithPropagation(namespaceValue).count;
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
  const ttlMs = freshness(namespace, options).hardMs;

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
        if (fresh.found && (!policy(namespace).staleMs || fresh.ttlMs > 0))
          return { value: fresh.value, hydrateTtlMs: fresh.ttlMs };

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
        return { value, committed: true, hydrateTtlMs: ttlMs };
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
    if (cached.found && (!policy(namespace).staleMs || cached.ttlMs > 0))
      return { value: cached.value, hydrateTtlMs: cached.ttlMs };
  }

  const error = new AppError(503, "errors.internal");
  error.code = "CACHE_REFRESH_BUSY";
  throw error;
}

// SWR is deliberately restricted to public.* namespaces in configure().
// A bounded, per-namespace background refresh must never prolong obsolete data
// after a local mutation, Redis invalidation or lease expiry.
function scheduleRefresh(namespace, key, previous, producer, options = {}) {
  const id = namespace + ":" + key;
  if (refreshes.has(id)) return;
  const config = policy(namespace);
  const active = refreshCounts.get(namespace) || 0;
  if (active >= config.maxRefreshes) {
    metric(namespace).refreshSkipped += 1;
    return;
  }
  refreshCounts.set(namespace, active + 1);
  const generation = generations.get(namespace) || 0;
  const valid = () =>
    stores.get(namespace)?.get(key) === previous &&
    (generations.get(namespace) || 0) === generation &&
    !expired(previous);
  const task = Promise.resolve()
    .then(async () => {
      if (!valid()) return;
      let lease;
      let heartbeat;
      let timer;
      let lost = false;
      const controller = new AbortController();
      // Bound the WHOLE refresh: acquiring a lock and Redis GET/commit can
      // hang on half-open connections too, not only the producer.
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          const error = new Error("Cache background refresh timed out");
          error.code = "CACHE_REFRESH_TIMEOUT";
          reject(error);
        }, config.refreshTimeoutMs);
      });
      const bounded = work => Promise.race([Promise.resolve().then(work), deadline]);
      try {
        if (redis.singleflightReady()) {
          lease = await bounded(() => redis.acquire(namespace, key));
          if (!lease) {
            metric(namespace).refreshSkipped += 1;
            return;
          }
          // Protect owners of slower producers from lease expiration. A lost
          // lease or expired deadline will never commit the old result.
          heartbeat = setInterval(
            () => {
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
        }
        if (!valid() || controller.signal.aborted || lost) return;
        if (lease) {
          const current = await bounded(() => redis.get(namespace, key));
          if (!valid() || controller.signal.aborted || lost) return;
          // After lock handoff a different Node may have committed a fresh
          // value. Rehydrate it rather than invoking a duplicate producer.
          if (current.found && current.ttlMs > config.staleMs) {
            syncContext.run({ remote: true }, () =>
              writeEntry(namespace, key, current.value, { ttlMs: current.ttlMs, hydrate: true })
            );
            return;
          }
        }
        const value = await bounded(() => producer({ signal: controller.signal }));
        if (!valid() || controller.signal.aborted || lost || value === undefined) return;
        const hardMs = freshness(namespace, options).hardMs;
        if (lease) {
          if (!redis.singleflightReady() || !(await bounded(() => redis.commit(namespace, key, lease, value, hardMs))))
            return;
          if (!valid() || controller.signal.aborted || lost) return;
          syncContext.run({ remote: true }, () => writeEntry(namespace, key, value, { ttlMs: hardMs, hydrate: true }));
        } else {
          // L1-only refresh when Redis is unavailable or shared locking is
          // disabled: no unfenced queued L2 write after reconnect.
          if (valid() && !controller.signal.aborted)
            syncContext.run({ remote: true }, () => writeEntry(namespace, key, value, options));
        }
        metric(namespace).refreshes += 1;
      } catch (error) {
        metric(namespace).refreshErrors += 1;
        if (error?.code === "CACHE_REFRESH_TIMEOUT") metric(namespace).refreshTimeouts += 1;
      } finally {
        clearTimeout(timer);
        clearInterval(heartbeat);
        controller.abort();
        if (lease) {
          // Release is best-effort and bounded; a lost Redis link should not
          // hold the per-namespace refresh capacity indefinitely.
          await Promise.race([redis.release(namespace, key, lease.token).catch(() => {}), sleep(250)]);
        }
      }
    })
    .finally(() => {
      refreshes.delete(id);
      const left = (refreshCounts.get(namespace) || 1) - 1;
      if (left > 0) refreshCounts.set(namespace, left);
      else refreshCounts.delete(namespace);
    });
  refreshes.set(id, task);
}

function refreshHydratedStale(namespace, key, producer, options) {
  const entry = stores.get(namespace)?.get(key);
  if (!policy(namespace).staleMs || !entry || !stale(entry) || entry.value === undefined) return;
  metric(namespace).staleHits += 1;
  scheduleRefresh(namespace, key, entry, producer, options);
}

async function remember(namespaceValue, keyValue, producer, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const config = policy(namespace);
  const existing = stores.get(namespace)?.get(key);
  if (config.staleMs && existing && stale(existing) && existing.value !== undefined) {
    if (typeof producer !== "function") throw new TypeError("Cache producer must be a function");
    metric(namespace).staleHits += 1;
    scheduleRefresh(namespace, key, existing, producer, options);
    return existing.value;
  }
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
          if (remote.found && (!policy(namespace).staleMs || remote.ttlMs > 0)) {
            syncContext.run({ remote: true }, () =>
              writeEntry(namespace, key, remote.value, { ...options, ttlMs: remote.ttlMs, hydrate: true })
            );
            refreshHydratedStale(namespace, key, producer, options);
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
                  ttlMs: loaded.hydrateTtlMs === undefined ? options.ttlMs : loaded.hydrateTtlMs,
                  hydrate: loaded.committed || loaded.hydrateTtlMs !== undefined
                })
              );
            else writeEntry(namespace, key, loaded.value, options);
            if (loaded.hydrateTtlMs !== undefined && !loaded.committed)
              refreshHydratedStale(namespace, key, producer, options);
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

function rebuildGroups(namespace) {
  const groups = new Set([...stores.keys(), ...policies.keys(), ...rebuilders.keys()]);
  for (const key of pending.keys()) groups.add(key.slice(0, key.indexOf(":")));
  if (namespace && !groups.has(namespace) && !metrics.has(namespace)) throw new AppError(400, "errors.validation");
  return (namespace ? [namespace] : [...groups])
    .sort(
      (a, b) =>
        (rebuilders.get(a)?.priority ?? Infinity) - (rebuilders.get(b)?.priority ?? Infinity) || a.localeCompare(b)
    )
    .map(name => ({ name, entries: stores.get(name)?.size || 0, reload: rebuilders.has(name) }));
}

async function rebuildGroupWithReport(namespace, assertLease) {
  assertLease();
  const { count, propagation } = clearWithPropagation(namespace, true);
  let local = "cleared";
  const registered = rebuilders.get(namespace);
  if (registered) {
    try {
      await registered.handler();
      local = "reloaded";
    } catch (error) {
      local = "failed";
      require("./logger").warn("cache.rebuild_failed", { namespace, error });
    }
  }
  const shared = (await propagation) || { state: "unconfirmed" };
  assertLease();
  return { namespace, cleared: count, local, shared };
}

function scheduleRemoteRebuild(namespace) {
  const pending = remoteRebuilds.get(namespace);
  if (pending) {
    pending.dirty = true;
    return pending.task;
  }
  const state = { dirty: false };
  const task = syncContext.run({ remote: true }, async () => {
    try {
      await new Promise(resolve => setTimeout(resolve, 25));
      let outcome;
      do {
        state.dirty = false;
        try {
          const registered = rebuilders.get(namespace);
          if (registered) await registered.handler();
          else clearLocal(namespace);
          outcome = "applied";
        } catch (error) {
          require("./logger").warn("cache.redis_rebuild_failed", { namespace, error });
          outcome = "failed";
        }
        // A message received during a read requires one more read before acknowledging it.
      } while (state.dirty);
      return outcome;
    } finally {
      remoteRebuilds.delete(namespace);
    }
  });
  state.task = task;
  remoteRebuilds.set(namespace, state);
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
    const coalesced = remoteRebuilds.has(namespace);
    const outcome = await scheduleRemoteRebuild(namespace);
    return coalesced && outcome === "applied" ? "unconfirmed" : outcome;
  }
  if (message.op === "namespace") {
    clearLocal(namespace);
    return "applied";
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
  await Promise.all(
    [...Array.from(remoteRebuilds.values(), item => item.task), ...refreshes.values()].map(task => task.catch(() => {}))
  );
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
      jitterPct: policyValue.jitterPct,
      staleMs: policyValue.staleMs,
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
    refreshing: refreshes.size,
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
  rebuildGroups,
  rebuildGroupWithReport,
  resync,
  init,
  stop,
  snapshot,
  redisStatus: redis.stats,
  runSharedScript: (namespace, script, keys, args, options) =>
    redis.runSharedScript(normalizeNamespace(namespace), script, keys, args, options),
  stats
};
