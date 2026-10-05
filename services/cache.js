const DEFAULT_POLICY = Object.freeze({
  ttlMs: 0,
  maxEntries: 1000
});

const stores = new Map();
const policies = new Map();
const pending = new Map();
const metrics = new Map();
const rebuilders = new Map();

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
      clears: 0
    });
  }
  return metrics.get(namespace);
}

function store(namespace) {
  if (!stores.has(namespace)) stores.set(namespace, new Map());
  return stores.get(namespace);
}

function configure(namespaceValue, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const current = policies.get(namespace) || DEFAULT_POLICY;
  const ttlMs = options.ttlMs === undefined ? current.ttlMs : Number(options.ttlMs);
  const maxEntries = options.maxEntries === undefined ? current.maxEntries : Number(options.maxEntries);
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || ttlMs > 365 * 86400000) throw new TypeError("Invalid cache ttlMs");
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000)
    throw new TypeError("Invalid cache maxEntries");
  const policy = Object.freeze({ ttlMs, maxEntries });
  policies.set(namespace, policy);
  metric(namespace);
  enforce(namespace);
  return policy;
}

function registerRebuilder(namespaceValue, handler, priority = 100) {
  const namespace = normalizeNamespace(namespaceValue);
  if (typeof handler !== "function") throw new TypeError("Cache rebuilder must be a function");
  const rank = Number(priority);
  if (!Number.isFinite(rank)) throw new TypeError("Invalid cache rebuilder priority");
  rebuilders.set(namespace, { handler, priority: rank });
  return namespace;
}

function policy(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  return policies.get(namespace) || DEFAULT_POLICY;
}

function expired(entry, now = Date.now()) {
  return Boolean(entry?.expiresAt && entry.expiresAt <= now);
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
    metric(namespace).evictions += 1;
    removed += 1;
  }
  return removed;
}

function set(namespaceValue, keyValue, value, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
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
  return value;
}

function get(namespaceValue, keyValue, defaultValue = undefined) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const bucket = stores.get(namespace);
  const entry = bucket?.get(key);
  const stats = metric(namespace);
  if (!entry) {
    stats.misses += 1;
    return defaultValue;
  }
  if (expired(entry)) {
    bucket.delete(key);
    stats.expirations += 1;
    stats.misses += 1;
    return defaultValue;
  }

  stats.hits += 1;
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

function remove(namespaceValue, keyValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const deleted = stores.get(namespace)?.delete(key) === true;
  if (deleted) metric(namespace).deletes += 1;
  pending.delete(namespace + ":" + key);
  return deleted;
}

function clear(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  const count = stores.get(namespace)?.size || 0;
  stores.get(namespace)?.clear();
  for (const key of pending.keys()) if (key.startsWith(namespace + ":")) pending.delete(key);
  metric(namespace).clears += 1;
  return count;
}

function clearAll() {
  let count = 0;
  for (const namespace of new Set([...stores.keys(), ...policies.keys()])) count += clear(namespace);
  pending.clear();
  return count;
}

function keys(namespaceValue) {
  const namespace = normalizeNamespace(namespaceValue);
  sweepNamespace(namespace);
  return [...(stores.get(namespace)?.keys() || [])];
}

async function remember(namespaceValue, keyValue, producer, options = {}) {
  const namespace = normalizeNamespace(namespaceValue);
  const key = normalizeKey(keyValue);
  const cached = get(namespace, key, undefined);
  if (cached !== undefined) return cached;
  if (typeof producer !== "function") throw new TypeError("Cache producer must be a function");

  const pendingKey = namespace + ":" + key;
  if (pending.has(pendingKey)) return pending.get(pendingKey);
  const task = Promise.resolve()
    .then(producer)
    .then(value => {
      if (value !== undefined || options.cacheUndefined === true) set(namespace, key, value, options);
      return value;
    })
    .finally(() => pending.delete(pendingKey));
  pending.set(pendingKey, task);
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
  return {
    driver: "memory",
    totalEntries,
    namespaces: namespaces.length,
    hits: totalHits,
    misses: totalMisses,
    hitRate: totalHits + totalMisses ? Math.round((totalHits / (totalHits + totalMisses)) * 1000) / 10 : null,
    pending: pending.size,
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
  stats
};
