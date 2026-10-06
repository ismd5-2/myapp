const crypto = require("node:crypto");

function safePrefix(value) {
  return (
    String(value || "app")
      .trim()
      .replace(/[^a-z0-9_.-]/gi, "_")
      .slice(0, 80) || "app"
  );
}

function createRealtimeCluster(options = {}) {
  const env = options.env || process.env;
  const prefix = safePrefix(env.REDIS_PREFIX);
  const instanceId = options.instanceId || crypto.randomUUID();
  const configuredDriver = String(env.REALTIME_DRIVER || env.CACHE_DRIVER || "memory")
    .trim()
    .toLowerCase();
  const redisUrl = String(env.REDIS_URL || "").trim();
  const channel = prefix + ":realtime:cluster";
  const createClient =
    options.createClient ||
    (config => {
      return require("redis").createClient(config);
    });
  const connectTimeoutMs = Math.max(10, Number(options.connectTimeoutMs) || 3500);

  let client = null;
  let subscriber = null;
  let handler = null;
  let initPromise = null;
  let lastConnectedAt = null;
  let lastMessageAt = null;
  let lastError = null;
  const counters = {
    published: 0,
    received: 0,
    rateLimitHits: 0,
    errors: 0
  };

  function enabled() {
    return configuredDriver === "redis";
  }

  function ready() {
    return enabled() && Boolean(client?.isReady && subscriber?.isReady);
  }

  function recordError(error) {
    counters.errors += 1;
    lastError = {
      code: String(error?.code || error?.name || "REDIS_ERROR").slice(0, 80),
      message: String(error?.message || "redis error").slice(0, 300),
      at: new Date().toISOString()
    };
  }

  async function connectBounded(target) {
    let timer;
    try {
      await Promise.race([
        target.connect(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = new Error("Redis connection timeout");
            error.code = "REDIS_CONNECT_TIMEOUT";
            reject(error);
          }, connectTimeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  function setHandler(value) {
    handler = typeof value === "function" ? value : null;
  }

  async function init({ onMessage } = {}) {
    if (onMessage) setHandler(onMessage);
    if (!enabled()) return stats();
    if (!redisUrl) {
      recordError(Object.assign(new Error("REDIS_URL is required"), { code: "REDIS_URL_REQUIRED" }));
      return stats();
    }
    if (ready()) return stats();
    if (initPromise) return initPromise;
    // node-redis reconnects existing clients itself. Do not create a second pair while reconnecting.
    if (client || subscriber) return stats();

    initPromise = (async () => {
      try {
        const config = {
          url: redisUrl,
          socket: {
            connectTimeout: 3000,
            reconnectStrategy: retries => Math.min(250 * 2 ** Math.min(retries, 5), 5000)
          }
        };
        client = createClient(config);
        client.on?.("error", recordError);
        await connectBounded(client);

        subscriber = client.duplicate();
        subscriber.on?.("error", recordError);
        await connectBounded(subscriber);
        await subscriber.subscribe(channel, raw => {
          try {
            const message = JSON.parse(raw);
            if (!message || message.source === instanceId || !message.type) return;
            counters.received += 1;
            lastMessageAt = new Date().toISOString();
            Promise.resolve(handler?.(message)).catch(recordError);
          } catch (error) {
            recordError(error);
          }
        });

        await client.ping();
        lastConnectedAt = new Date().toISOString();
        lastError = null;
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

  async function publish(type, payload = {}) {
    if (!enabled()) return false;
    if (!ready()) await init();
    if (!ready()) return false;
    try {
      await client.publish(
        channel,
        JSON.stringify({
          id: crypto.randomUUID(),
          source: instanceId,
          type: String(type || "").slice(0, 120),
          payload,
          at: Date.now()
        })
      );
      counters.published += 1;
      return true;
    } catch (error) {
      recordError(error);
      return false;
    }
  }

  async function hitRateLimit(key, windowMs, now = Date.now()) {
    if (!enabled()) return null;
    if (!ready()) await init();
    if (!ready()) return null;
    const duration = Math.max(1, Number(windowMs) || 60_000);
    const bucket = Math.floor(now / duration);
    const resetAt = (bucket + 1) * duration;
    const encoded = Buffer.from(String(key), "utf8").toString("base64url");
    const redisKey = `${prefix}:ratelimit:${encoded}:${bucket}`;
    const ttl = Math.max(1, resetAt - now);
    const script =
      "local c=redis.call('INCR',KEYS[1]); if c==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]); end; return c";
    try {
      const count = Number(await client.sendCommand(["EVAL", script, "1", redisKey, String(ttl)]));
      counters.rateLimitHits += 1;
      return { count, resetAt };
    } catch (error) {
      recordError(error);
      return null;
    }
  }

  async function ping() {
    if (!ready()) {
      if (enabled()) await init();
      return stats();
    }
    try {
      await client.ping();
      lastError = null;
    } catch (error) {
      recordError(error);
    }
    return stats();
  }

  async function stop() {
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
      instanceId,
      lastConnectedAt,
      lastMessageAt,
      lastError,
      ...counters
    };
  }

  return {
    init,
    stop,
    publish,
    hitRateLimit,
    ping,
    stats,
    ready,
    setHandler,
    get instanceId() {
      return instanceId;
    }
  };
}

const cluster = createRealtimeCluster();

module.exports = {
  ...cluster,
  createRealtimeCluster
};
