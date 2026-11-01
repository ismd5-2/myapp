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
  const commandTimeoutMs = Math.min(
    10000,
    Math.max(100, Number(options.commandTimeoutMs ?? env.REDIS_COMMAND_TIMEOUT_MS) || 1500)
  );
  const connectTimeoutMs = Math.max(10, Number(options.connectTimeoutMs) || 3500);

  let client = null;
  let subscriber = null;
  let handler = null;
  let initPromise = null;
  let lastConnectedAt = null;
  let lastMessageAt = null;
  let lastError = null;
  let reconnectHandler = null;
  let resyncPending = null;
  let needsResync = true;
  let resyncEpoch = 0;
  let resyncTimer = null;
  let lastResyncAt = null;
  let resyncStatus = "pending";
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
    if (error?.constructor?.name === "TimeoutError") {
      try {
        subscriber?.destroy?.();
      } catch {}
      try {
        client?.destroy?.();
      } catch {}
      subscriber = null;
      client = null;
      resyncEpoch += 1;
      needsResync = true;
      resyncStatus = "pending";
    }
    counters.errors += 1;
    lastError = {
      code: String(error?.code || error?.name || "REDIS_ERROR").slice(0, 80),
      message: String(error?.message || "redis error").slice(0, 300),
      at: new Date().toISOString()
    };
  }

  // Native command options do not guarantee that a reply arrives on an
  // already half-open transport. Bound the application promise as well.
  async function command(work) {
    const connection = client;
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() => work(connection)),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            if (client === connection) {
              try {
                subscriber?.destroy?.();
              } catch {}
              try {
                connection?.destroy?.();
              } catch {}
              client = null;
              subscriber = null;
              resyncEpoch++;
              needsResync = true;
              resyncStatus = "pending";
            }
            reject(Object.assign(new Error("Redis command timeout"), { code: "REDIS_COMMAND_TIMEOUT" }));
          }, commandTimeoutMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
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

  async function resync() {
    if (!ready() || !reconnectHandler || !needsResync) return;
    if (resyncPending) return resyncPending;
    const epoch = resyncEpoch;
    resyncStatus = "running";
    resyncPending = Promise.resolve()
      .then(reconnectHandler)
      .then(() => {
        needsResync = !ready() || epoch !== resyncEpoch;
        resyncStatus = needsResync ? "pending" : "ready";
        lastResyncAt = new Date().toISOString();
      })
      .catch(error => {
        resyncStatus = "failed";
        recordError(error);
      })
      .finally(() => {
        resyncPending = null;
      });
    return resyncPending;
  }

  function setReconnectHandler(value) {
    reconnectHandler = typeof value === "function" ? value : null;
    if (resyncTimer) clearInterval(resyncTimer);
    resyncTimer = null;
    if (reconnectHandler && enabled()) {
      resyncTimer = setInterval(() => resync().catch(recordError), 5000);
      resyncTimer.unref?.();
      resync().catch(recordError);
    }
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
          disableOfflineQueue: true,
          commandsQueueMaxLength: 1000,
          commandOptions: { timeout: commandTimeoutMs },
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
        for (const event of ["reconnecting", "end"])
          subscriber.on?.(event, () => {
            resyncEpoch += 1;
            needsResync = true;
            resyncStatus = "pending";
          });
        subscriber.on?.("ready", () => {
          resyncEpoch += 1;
          needsResync = true;
          lastConnectedAt = new Date().toISOString();
          resync().catch(recordError);
        });
        await connectBounded(subscriber);
        await command(() =>
          subscriber.subscribe(channel, raw => {
            try {
              const message = JSON.parse(raw);
              if (!message || message.source === instanceId || !message.type) return;
              counters.received += 1;
              lastMessageAt = new Date().toISOString();
              Promise.resolve(handler?.(message)).catch(recordError);
            } catch (error) {
              recordError(error);
            }
          })
        );

        await command(connection => connection.ping());
        lastConnectedAt = new Date().toISOString();
        lastError = null;
        await resync();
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
      await command(connection =>
        connection.publish(
          channel,
          JSON.stringify({
            id: crypto.randomUUID(),
            source: instanceId,
            type: String(type || "").slice(0, 120),
            payload,
            at: Date.now()
          })
        )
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
      const count = Number(
        await command(connection => connection.sendCommand(["EVAL", script, "1", redisKey, String(ttl)]))
      );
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
      await command(connection => connection.ping());
      lastError = null;
    } catch (error) {
      recordError(error);
    }
    return stats();
  }

  async function stop() {
    // A CLI incident publisher may still be opening its Redis connections.
    await initPromise;
    setReconnectHandler(null);
    await resyncPending;
    needsResync = true;
    try {
      await command(() => subscriber?.unsubscribe?.(channel));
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
      resyncStatus: enabled() ? resyncStatus : "disabled",
      lastResyncAt,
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
    setReconnectHandler,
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
