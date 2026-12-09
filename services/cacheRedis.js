const crypto = require("node:crypto");
const { EJSON } = require("bson");
const runtime = require("./runtimeIdentity");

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
  const singleflight = String(env.CACHE_DISTRIBUTED_SINGLEFLIGHT || "false").toLowerCase() === "true";
  const VERSION_TTL_MS = 600000;
  const createClient =
    options.createClient ||
    (config => {
      return require("redis").createClient(config);
    });
  const commandTimeoutMs = Math.min(
    10000,
    Math.max(100, Number(options.commandTimeoutMs ?? env.REDIS_COMMAND_TIMEOUT_MS) || 1500)
  );
  let recoveryTimer = null;
  let stopped = false;
  let needsResync = false;
  const initialConnectTimeoutMs = Math.max(10, Number(options.connectTimeoutMs) || 3500);

  let synchronized = false;
  let client = null;
  let subscriber = null;
  let invalidationHandler = null;
  let initPromise = null;
  const queues = new Map();
  const confirmations = new Map();
  const counters = {
    reads: 0,
    hits: 0,
    misses: 0,
    writes: 0,
    deletes: 0,
    clears: 0,
    invalidations: 0,
    errors: 0,
    timeouts: 0,
    locksAcquired: 0,
    locksContended: 0,
    locksLost: 0,
    lockCommits: 0
  };
  let lastError = null;
  let lastConnectedAt = null;
  let lastInvalidationAt = null;
  let lastLatencyMs = null;

  function enabled() {
    return configuredDriver === "redis";
  }

  function ready() {
    return enabled() && synchronized && Boolean(client?.isReady && subscriber?.isReady);
  }

  function key(namespace, cacheKey) {
    const encoded = Buffer.from(String(cacheKey), "utf8").toString("base64url");
    return prefix + ":cache:" + namespace + ":" + encoded;
  }

  function namespacePattern(namespace) {
    return prefix + ":cache:" + namespace + ":*";
  }

  function keyRevision(namespace, cacheKey) {
    return prefix + ":cache-revision:key:" + namespace + ":" + Buffer.from(String(cacheKey)).toString("base64url");
  }

  function namespaceRevision(namespace) {
    return prefix + ":cache-revision:namespace:" + namespace;
  }

  function lockKey(namespace, cacheKey) {
    return prefix + ":cache-lock:" + namespace + ":" + Buffer.from(String(cacheKey)).toString("base64url");
  }

  function singleflightReady() {
    return singleflight && ready();
  }

  // A half-open TCP connection can remain "ready" while never answering.
  // Bound every command, discard that connection on timeout and never replay
  // queued cache writes on a recovered connection.
  async function command(work, requestedDeadlineMs) {
    const deadlineMs = requestedDeadlineMs ?? commandTimeoutMs;
    const connection = client;
    const controller = new AbortController();
    const settings = { timeout: deadlineMs, abortSignal: controller.signal };
    const target = connection?.withCommandOptions?.(settings) || connection;
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() => work(target, settings)),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const error = Object.assign(new Error("Redis command timeout"), { code: "CACHE_REDIS_TIMEOUT" });
            counters.timeouts += 1;
            controller.abort();
            if (client === connection && requestedDeadlineMs === undefined) {
              needsResync = true;
              synchronized = false;
              try {
                subscriber?.destroy?.();
              } catch {}
              try {
                connection?.destroy?.();
              } catch {}
              client = null;
              subscriber = null;
              if (!stopped && !recoveryTimer) {
                recoveryTimer = setTimeout(() => {
                  recoveryTimer = null;
                  if (!stopped) init().catch(recordError);
                }, 1000);
                recoveryTimer.unref?.();
              }
            }
            reject(error);
          }, deadlineMs);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function evaluate(script, keys, args = [], deadlineMs) {
    try {
      return await command(
        (connection, settings) =>
          connection.sendCommand(["EVAL", script, String(keys.length), ...keys, ...args.map(String)], settings),
        deadlineMs
      );
    } catch (error) {
      recordError(error);
      throw error;
    }
  }

  async function runSharedScript(namespace, script, keys, args, { deadlineMs, notify = false } = {}) {
    if (!ready()) throw Object.assign(new Error("Core Redis is unavailable"), { code: "CACHE_REDIS_UNAVAILABLE" });
    const scopedKeys = keys.map(name => prefix + ":shared:{" + prefix + ":" + namespace + "}:" + name);
    if (notify) {
      scopedKeys.push(channel);
      args = [...args, JSON.stringify({ op: "namespace", namespace, source: instanceId, at: Date.now() })];
    }
    return evaluate(script, scopedKeys, args, deadlineMs);
  }

  const ACQUIRE =
    "if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then return {redis.call('GET', KEYS[2]) or '0', redis.call('GET', KEYS[3]) or '0'} end return nil";
  const RENEW =
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0";
  const RELEASE = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
  const COMMIT = [
    "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end",
    "if (redis.call('GET', KEYS[3]) or '0') ~= ARGV[2] then return 0 end",
    "if (redis.call('GET', KEYS[4]) or '0') ~= ARGV[3] then return 0 end",
    "redis.call('INCR', KEYS[4]); redis.call('PEXPIRE', KEYS[4], ARGV[6])",
    "if tonumber(ARGV[5]) > 0 then redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[5]) else redis.call('SET', KEYS[2], ARGV[4]) end",
    "redis.call('PUBLISH', KEYS[5], ARGV[7]); redis.call('DEL', KEYS[1]); return 1"
  ].join(" ");
  const VERSIONED_SET = [
    "redis.call('INCR', KEYS[2]); redis.call('PEXPIRE', KEYS[2], ARGV[3])",
    "if tonumber(ARGV[2]) > 0 then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) else redis.call('SET', KEYS[1], ARGV[1]) end",
    "return 1"
  ].join(" ");
  const DELETE_IF_UNCHANGED =
    "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
  const VERSIONED_DEL =
    "redis.call('INCR', KEYS[2]); redis.call('PEXPIRE', KEYS[2], ARGV[1]); return redis.call('DEL', KEYS[1])";

  async function acquire(namespace, cacheKey, leaseMs = 15000) {
    if (!singleflightReady()) return null;
    const token = crypto.randomUUID();
    const lease = Math.min(30000, Math.max(1000, Number(leaseMs) || 15000));
    const result = await evaluate(
      ACQUIRE,
      [lockKey(namespace, cacheKey), namespaceRevision(namespace), keyRevision(namespace, cacheKey)],
      [token, lease]
    );
    if (!result) {
      counters.locksContended += 1;
      return null;
    }
    counters.locksAcquired += 1;
    return { token, namespaceVersion: String(result[0]), keyVersion: String(result[1]), leaseMs: lease };
  }

  async function renew(namespace, cacheKey, token, leaseMs) {
    if (!singleflightReady()) return false;
    const result = await evaluate(RENEW, [lockKey(namespace, cacheKey)], [token, leaseMs]);
    if (Number(result) !== 1) counters.locksLost += 1;
    return Number(result) === 1;
  }

  async function release(namespace, cacheKey, token) {
    if (!singleflightReady()) return false;
    return Number(await evaluate(RELEASE, [lockKey(namespace, cacheKey)], [token])) === 1;
  }

  async function commit(namespace, cacheKey, lease, value, ttlMs) {
    if (!singleflightReady()) return false;
    const message = JSON.stringify({ op: "key", namespace, key: String(cacheKey), source: instanceId, at: Date.now() });
    const result = await evaluate(
      COMMIT,
      [
        lockKey(namespace, cacheKey),
        key(namespace, cacheKey),
        namespaceRevision(namespace),
        keyRevision(namespace, cacheKey),
        channel
      ],
      [
        lease.token,
        lease.namespaceVersion,
        lease.keyVersion,
        payload(value, ttlMs),
        Math.max(0, Math.round(ttlMs)),
        VERSION_TTL_MS,
        message
      ]
    );
    if (Number(result) !== 1) {
      counters.locksLost += 1;
      return false;
    }
    counters.lockCommits += 1;
    counters.writes += 1;
    return true;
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
        return work();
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
    return command(connection =>
      connection.publish(channel, JSON.stringify({ ...message, source: instanceId, at: Date.now() }))
    );
  }

  async function handleMessage(raw) {
    const message = JSON.parse(raw);
    if (!message) return;
    if (message.source === instanceId) {
      const tracker = confirmations.get(message.reportId);
      if (message.op === "namespace" && tracker?.namespace === message.namespace) {
        tracker.selfSeen = true;
        if (tracker.peers.size + 1 >= tracker.expected) tracker.finish();
      }
      return;
    }
    if (message.op === "rebuild_confirmation") {
      const tracker = confirmations.get(message.reportId);
      if (
        tracker?.namespace === message.group &&
        typeof message.source === "string" &&
        message.source.length <= 120 &&
        typeof message.node === "string" &&
        message.node.length <= 160 &&
        ["applied", "failed", "unconfirmed"].includes(message.outcome) &&
        tracker.peers.size < 32
      ) {
        tracker.peers.set(message.source, { instanceId: message.source, node: message.node, outcome: message.outcome });
        if (tracker.peers.size + Number(tracker.selfSeen) >= tracker.expected) tracker.finish();
      }
      return;
    }
    counters.invalidations += 1;
    lastInvalidationAt = new Date().toISOString();
    const outcome = await invalidationHandler?.(message);
    if (message.op === "namespace" && /^[a-f0-9-]{36}$/.test(message.reportId) && outcome) {
      await publish({
        op: "rebuild_confirmation",
        reportId: message.reportId,
        group: message.namespace,
        node: runtime.nodeId(),
        outcome
      });
    }
  }

  async function publishRebuild(namespace, removed) {
    const reportId = crypto.randomUUID();
    let finish, timer;
    const completed = new Promise(resolve => (finish = resolve));
    const tracker = { namespace, peers: new Map(), selfSeen: false, expected: Infinity, finish };
    confirmations.set(reportId, tracker);
    try {
      const recipients = await publish({ op: "namespace", namespace, reportId });
      if (!Number.isInteger(recipients)) return { state: "unconfirmed", removed };
      tracker.expected = Math.min(33, recipients);
      if (tracker.peers.size + Number(tracker.selfSeen) < tracker.expected)
        await Promise.race([completed, new Promise(resolve => (timer = setTimeout(resolve, 1000)))]);
      const expectedPeers = Math.max(0, recipients - Number(tracker.selfSeen));
      return { state: "published", removed, recipients, expectedPeers, peers: [...tracker.peers.values()] };
    } finally {
      clearTimeout(timer);
      confirmations.delete(reportId);
    }
  }

  async function deletePattern(pattern) {
    if (!ready()) return 0;
    let removed = 0;
    await command(async (connection, settings) => {
      for await (const batch of connection.scanIterator({ MATCH: pattern, COUNT: 200 })) {
        if (settings.abortSignal.aborted) return;
        const keys = Array.isArray(batch) ? batch : [batch];
        if (!keys.length) continue;
        await connection.sendCommand(["UNLINK", ...keys.map(String)], settings);
        removed += keys.length;
      }
    });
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
    stopped = false;
    if (!enabled()) return stats();
    if (!redisUrl) {
      recordError(Object.assign(new Error("REDIS_URL is required"), { code: "REDIS_URL_REQUIRED" }));
      return stats();
    }
    if (ready()) return stats();
    if (initPromise) return initPromise;
    if (client || subscriber) {
      if (client?.isReady && subscriber?.isReady && !synchronized) {
        initPromise = Promise.resolve()
          .then(async () => {
            await invalidationHandler?.({ op: "resync" });
            needsResync = false;
            synchronized = true;
            return stats();
          })
          .catch(error => {
            recordError(error);
            return stats();
          })
          .finally(() => {
            initPromise = null;
          });
        return initPromise;
      }
      return stats();
    }

    initPromise = (async () => {
      try {
        client = createClient({
          url: redisUrl,
          // Cache operations are disposable: reject commands when offline,
          // never replay a delayed mutation after reconnect.
          disableOfflineQueue: true,
          commandsQueueMaxLength: 1000,
          commandOptions: { timeout: commandTimeoutMs },
          socket: {
            connectTimeout: 3000,
            reconnectStrategy: retries => Math.min(250 * 2 ** Math.min(retries, 5), 5000)
          }
        });
        client.on?.("error", onClientError);
        await connectBounded(client);
        const started = performance.now();
        await command(connection => connection.ping());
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
          synchronized = false;
          needsResync = true;
          init().catch(recordError);
        });
        await connectBounded(subscriber);
        await command(() => subscriber.subscribe(channel, raw => handleMessage(raw).catch(recordError)));
        if (needsResync) {
          await invalidationHandler?.({ op: "resync" });
          needsResync = false;
        }
        synchronized = true;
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
      const raw = await command(connection => connection.get(key(namespace, cacheKey)));
      if (!raw) {
        counters.misses += 1;
        return { found: false };
      }
      const parsed = parse(raw);
      if (!parsed || parsed.expired) {
        counters.misses += 1;
        if (parsed?.expired)
          enqueue(namespace, () =>
            singleflight
              ? evaluate(DELETE_IF_UNCHANGED, [key(namespace, cacheKey)], [raw])
              : command(connection => connection.del(key(namespace, cacheKey)))
          );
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
      if (singleflight)
        await evaluate(
          VERSIONED_SET,
          [redisKey, keyRevision(namespace, cacheKey)],
          [serialized, ttlMs > 0 ? Math.max(1, Math.round(ttlMs)) : 0, VERSION_TTL_MS]
        );
      else if (ttlMs > 0)
        await command(connection => connection.set(redisKey, serialized, { PX: Math.max(1, Math.round(ttlMs)) }));
      else await command(connection => connection.set(redisKey, serialized));
      counters.writes += 1;
      await publish({ op: "key", namespace, key: String(cacheKey) });
    });
  }

  function remove(namespace, cacheKey) {
    return enqueue(namespace, async () => {
      if (singleflight)
        await evaluate(VERSIONED_DEL, [key(namespace, cacheKey), keyRevision(namespace, cacheKey)], [VERSION_TTL_MS]);
      else await command(connection => connection.del(key(namespace, cacheKey)));
      counters.deletes += 1;
      await publish({ op: "key", namespace, key: String(cacheKey) });
    });
  }

  function clear(namespace, report = false) {
    if (report && !enabled()) return Promise.resolve({ state: "off" });
    if (report && !ready()) return Promise.resolve({ state: "unavailable" });
    return enqueue(namespace, async () => {
      if (singleflight) {
        await command(connection => connection.sendCommand(["INCR", namespaceRevision(namespace)]));
        await command(connection =>
          connection.sendCommand(["PEXPIRE", namespaceRevision(namespace), String(VERSION_TTL_MS)])
        );
      }
      const removed = await deletePattern(namespacePattern(namespace));
      counters.clears += 1;
      if (report) return publishRebuild(namespace, removed);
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
      await command(connection => connection.ping());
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
    stopped = true;
    synchronized = false;
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
    await flush();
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
      singleflightEnabled: singleflight,
      driver: enabled() ? "redis" : "memory",
      status: enabled() ? (ready() ? "up" : "degraded") : "disabled",
      connected: ready(),
      latencyMs: lastLatencyMs,
      lastConnectedAt,
      lastInvalidationAt,
      lastError,
      commandTimeoutMs,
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
    ready,
    singleflightReady,
    runSharedScript,
    acquire,
    renew,
    release,
    commit
  };
}

module.exports = { createRedisDriver };
