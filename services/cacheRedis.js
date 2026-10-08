const crypto = require("node:crypto");
const { EJSON } = require("bson");

function safePrefix(value) {
  return (
    String(value || "app")
      .trim()
      .replace(/[^a-z0-9_.-]/gi, "_")
      .slice(0, 80) || "app"
  );
}

function createRedisDriver(options = {}) {
  const env = options.env || process.env;
  const instanceId = options.instanceId || crypto.randomUUID();
  const prefix = safePrefix(env.REDIS_PREFIX);
  const channel = prefix + ":cache:invalidate";
  const configuredDriver = String(env.CACHE_DRIVER || "memory")
    .trim()
    .toLowerCase();
  const redisUrl = String(env.REDIS_URL || "").trim();
  const createClient =
    options.createClient ||
    (config => {
      return require("redis").createClient(config);
    });
  const initialConnectTimeoutMs = Math.max(10, Number(options.connectTimeoutMs) || 3500);

  let client = null;
  let subscriber = null;
  let invalidationHandler = null;
  let initPromise = null;
  const queues = new Map();
  const counters = {
    reads: 0,
    hits: 0,
    misses: 0,
    writes: 0,
    deletes: 0,
    clears: 0,
    invalidations: 0,
    errors: 0
  };
  let lastError = null;
  let lastConnectedAt = null;
  let lastInvalidationAt = null;
  let lastLatencyMs = null;

  function enabled() {
    return configuredDriver === "redis";
  }

  function ready() {
    return enabled() && Boolean(client?.isReady && subscriber?.isReady);
  }

  function key(namespace, cacheKey) {
    const encoded = Buffer.from(String(cacheKey), "utf8").toString("base64url");
    return prefix + ":cache:" + namespace + ":" + encoded;
  }

  function namespacePattern(namespace) {
    return prefix + ":cache:" + namespace + ":*";
  }

  function recordError(error) {
    counters.errors += 1;
    lastError = {
      code: String(error?.code || error?.name || "REDIS_ERROR").slice(0, 80),
      at: new Date().toISOString()
    };
  }

  function onClientError(error) {
    recordError(error);
  }

  function payload(value, ttlMs) {
    const now = Date.now();
    return EJSON.stringify({
      value: value === undefined ? null : value,
      undefinedValue: value === undefined,
      expiresAt: ttlMs > 0 ? now + ttlMs : 0
    });
  }

  function parse(raw) {
    if (!raw) return null;
    const parsed = EJSON.parse(raw);
    const expiresAt = Number(parsed?.expiresAt) || 0;
    if (expiresAt && expiresAt <= Date.now()) return { expired: true };
    return {
      value: parsed?.undefinedValue ? undefined : parsed?.value,
      ttlMs: expiresAt ? Math.max(1, expiresAt - Date.now()) : 0
    };
  }

  function enqueue(namespace, work) {
    const previous = queues.get(namespace) || Promise.resolve();
    const task = previous
      .catch(() => {})
      .then(async () => {
        if (!ready()) return;
        await work();
      })
      .catch(recordError)
      .finally(() => {
        if (queues.get(namespace) === task) queues.delete(namespace);
      });
    queues.set(namespace, task);
    return task;
  }

  async function publish(message) {
    if (!ready()) return;
    await client.publish(channel, JSON.stringify({ ...message, source: instanceId, at: Date.now() }));
  }

  async function deletePattern(pattern) {
    if (!ready()) return 0;
    let removed = 0;
    for await (const batch of client.scanIterator({ MATCH: pattern, COUNT: 200 })) {
      const keys = Array.isArray(batch) ? batch : [batch];
      if (!keys.length) continue;
      await client.sendCommand(["UNLINK", ...keys.map(String)]);
      removed += keys.length;
    }
    return removed;
  }

  async function connectBounded(target, timeoutMs = initialConnectTimeoutMs) {
    let timer;
    try {
      await Promise.race([
        target.connect(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error("Redis connection timeout");
            error.code = "REDIS_CONNECT_TIMEOUT";
            reject(error);
          }, timeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function init({ onInvalidate } = {}) {
    if (typeof onInvalidate === "function") invalidationHandler = onInvalidate;
    if (!enabled()) return stats();
    if (!redisUrl) {
      recordError(Object.assign(new Error("REDIS_URL is required"), { code: "REDIS_URL_REQUIRED" }));
      return stats();
    }
    if (ready()) return stats();
    if (initPromise) return initPromise;
    if (client || subscriber) return stats();

    initPromise = (async () => {
      try {
        client = createClient({
          url: redisUrl,
          socket: {
            connectTimeout: 3000,
            reconnectStrategy: retries => Math.min(250 * 2 ** Math.min(retries, 5), 5000)
          }
        });
        client.on?.("error", onClientError);
        await connectBounded(client);
        const started = performance.now();
        await client.ping();
        lastLatencyMs = Math.round((performance.now() - started) * 10) / 10;
        lastConnectedAt = new Date().toISOString();
        lastError = null;

        subscriber = client.duplicate();
        subscriber.on?.("error", onClientError);
        let firstReady = true;
        subscriber.on?.("ready", () => {
          if (firstReady) {
            firstReady = false;
            return;
          }
          Promise.resolve(invalidationHandler?.({ op: "resync" })).catch(recordError);
        });
        await connectBounded(subscriber);
        await subscriber.subscribe(channel, raw => {
          try {
            const message = JSON.parse(raw);
            if (!message || message.source === instanceId) return;
            counters.invalidations += 1;
            lastInvalidationAt = new Date().toISOString();
            Promise.resolve(invalidationHandler?.(message)).catch(recordError);
          } catch (error) {
            recordError(error);
          }
        });
      } catch (error) {
        recordError(error);
        try {
          subscriber?.destroy?.();
          client?.destroy?.();
        } catch {}
        subscriber = null;
        client = null;
      }
      return stats();
    })().finally(() => {
      initPromise = null;
    });

    return initPromise;
  }

  async function get(namespace, cacheKey) {
    if (!ready()) return { found: false };
    counters.reads += 1;
    try {
      const raw = await client.get(key(namespace, cacheKey));
      if (!raw) {
        counters.misses += 1;
        return { found: false };
      }
      const parsed = parse(raw);
      if (!parsed || parsed.expired) {
        counters.misses += 1;
        if (parsed?.expired) enqueue(namespace, () => client.del(key(namespace, cacheKey)));
        return { found: false };
      }
      counters.hits += 1;
      return { found: true, value: parsed.value, ttlMs: parsed.ttlMs };
    } catch (error) {
      recordError(error);
      return { found: false };
    }
  }

  function set(namespace, cacheKey, value, ttlMs = 0) {
    return enqueue(namespace, async () => {
      const redisKey = key(namespace, cacheKey);
      const serialized = payload(value, ttlMs);
      if (ttlMs > 0) await client.set(redisKey, serialized, { PX: Math.max(1, Math.round(ttlMs)) });
      else await client.set(redisKey, serialized);
      counters.writes += 1;
      await publish({ op: "key", namespace, key: String(cacheKey) });
    });
  }

  function remove(namespace, cacheKey) {
    return enqueue(namespace, async () => {
      await client.del(key(namespace, cacheKey));
      counters.deletes += 1;
      await publish({ op: "key", namespace, key: String(cacheKey) });
    });
  }

  function clear(namespace) {
    return enqueue(namespace, async () => {
      await deletePattern(namespacePattern(namespace));
      counters.clears += 1;
      await publish({ op: "namespace", namespace });
    });
  }

  async function ping() {
    if (!ready()) {
      if (enabled()) await init();
      return stats();
    }
    try {
      const started = performance.now();
      await client.ping();
      lastLatencyMs = Math.round((performance.now() - started) * 10) / 10;
      lastConnectedAt = lastConnectedAt || new Date().toISOString();
      lastError = null;
    } catch (error) {
      recordError(error);
    }
    return stats();
  }

  async function flush() {
    await Promise.all([...queues.values()].map(task => task.catch(() => {})));
  }

  async function stop() {
    await flush();
    try {
      await subscriber?.unsubscribe?.(channel);
    } catch {}
    try {
      subscriber?.destroy?.();
    } catch {}
    try {
      client?.destroy?.();
    } catch {}
    subscriber = null;
    client = null;
    initPromise = null;
  }

  function stats() {
    return {
      configured: enabled(),
      driver: enabled() ? "redis" : "memory",
      status: enabled() ? (ready() ? "up" : "degraded") : "disabled",
      connected: ready(),
      latencyMs: lastLatencyMs,
      lastConnectedAt,
      lastInvalidationAt,
      lastError,
      pendingWrites: queues.size,
      ...counters
    };
  }

  return {
    init,
    stop,
    flush,
    get,
    set,
    remove,
    clear,
    ping,
    stats,
    ready
  };
}

module.exports = { createRedisDriver };
