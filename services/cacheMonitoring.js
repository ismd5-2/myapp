const cache = require("./cache");
const permissions = require("./adminPermissions");
const cluster = require("./realtimeCluster");

// CC4 starts as an in-memory, bounded diagnostic sampler. It never persists
// cache values, keys, usernames, IP addresses, or other user content.
function createMonitor(options = {}) {
  const intervalMs = options.intervalMs ?? 5000;
  const limit = options.limit ?? 120;
  if (!Number.isInteger(intervalMs) || intervalMs < 100 || intervalMs > 60000)
    throw new TypeError("Invalid cache monitoring interval");
  if (!Number.isInteger(limit) || limit < 2 || limit > 360)
    throw new TypeError("Invalid cache monitoring sample limit");

  const samples = [];
  let last = null;
  const counter = (value, field) => Math.max(0, Number(value?.[field]) || 0);
  const extract = snapshot => {
    const redis = snapshot?.distributed || {};
    const totals = (snapshot?.items || []).reduce(
      (result, item) => {
        for (const field of [
          "staleHits",
          "refreshes",
          "refreshErrors",
          "refreshTimeouts",
          "refreshSkipped",
          "invalidatedLoads"
        ])
          result[field] += counter(item, field);
        return result;
      },
      { staleHits: 0, refreshes: 0, refreshErrors: 0, refreshTimeouts: 0, refreshSkipped: 0, invalidatedLoads: 0 }
    );
    return {
      l1Hits: counter(snapshot, "hits"),
      l1Misses: counter(snapshot, "misses"),
      redisHits: counter(redis, "hits"),
      redisMisses: counter(redis, "misses"),
      redisErrors: counter(redis, "errors"),
      locksAcquired: counter(redis, "locksAcquired"),
      locksContended: counter(redis, "locksContended"),
      locksLost: counter(redis, "locksLost"),
      lockCommits: counter(redis, "lockCommits"),
      ...totals
    };
  };
  const delta = (current, previous) =>
    Object.fromEntries(Object.keys(current).map(k => [k, Math.max(0, current[k] - (previous?.[k] ?? current[k]))]));
  const rate = (hits, misses) => {
    const total = hits + misses;
    return total ? Math.round((hits / total) * 1000) / 10 : null;
  };

  function observe(snapshot, now = Date.now()) {
    if (!snapshot || !Number.isFinite(now)) throw new TypeError("Invalid cache monitoring sample");
    if (last && now - last.at < intervalMs && now >= last.at) return view(snapshot);
    const counters = extract(snapshot);
    const elapsed = last ? Math.max(1, now - last.at) / 1000 : 0;
    const changes = delta(counters, last?.counters);
    const redis = snapshot.distributed || {};
    const alerts = [];

    if (redis.configured && !redis.connected) alerts.push({ code: "redis_degraded", severity: "critical", value: 1 });
    if (changes.locksLost) alerts.push({ code: "lock_lost", severity: "warning", value: changes.locksLost });
    if (changes.redisErrors) alerts.push({ code: "redis_errors", severity: "warning", value: changes.redisErrors });
    if (changes.refreshTimeouts)
      alerts.push({ code: "refresh_timeout", severity: "warning", value: changes.refreshTimeouts });
    if (changes.refreshErrors)
      alerts.push({ code: "refresh_error", severity: "warning", value: changes.refreshErrors });
    const lockTries = changes.locksAcquired + changes.locksContended;
    if (lockTries >= 10 && changes.locksContended / lockTries >= 0.8)
      alerts.push({
        code: "lock_contention",
        severity: "warning",
        value: Math.round((changes.locksContended / lockTries) * 100)
      });
    const l1Requests = changes.l1Hits + changes.l1Misses;
    if (l1Requests >= 30 && rate(changes.l1Hits, changes.l1Misses) < 25)
      alerts.push({ code: "low_l1_hit_rate", severity: "warning", value: rate(changes.l1Hits, changes.l1Misses) });

    const point = {
      at: new Date(now).toISOString(),
      timestamp: now,
      l1Entries: counter(snapshot, "totalEntries"),
      l1HitRate: rate(changes.l1Hits, changes.l1Misses),
      l1LifetimeHitRate: snapshot.hitRate ?? null,
      redisConnected: Boolean(redis.connected),
      redisConfigured: Boolean(redis.configured),
      redisLatencyMs: Number.isFinite(redis.latencyMs) ? redis.latencyMs : null,
      pending: counter(snapshot, "pending"),
      refreshing: counter(snapshot, "refreshing"),
      lockContentionPercent: lockTries ? Math.round((changes.locksContended / lockTries) * 1000) / 10 : null,
      rates: Object.fromEntries(
        Object.entries(changes).map(([key, value]) => [key, elapsed ? Math.round((value / elapsed) * 100) / 100 : 0])
      ),
      changes,
      alerts
    };
    samples.push(point);
    if (samples.length > limit) samples.shift();
    last = { at: now, counters };
    return view(snapshot);
  }

  function view(snapshot) {
    return {
      mode: "memory",
      node: {
        id: options.nodeId || cluster.instanceId,
        label: String(process.env.CLUSTER_NODE_LABEL || "").slice(0, 120)
      },
      intervalMs,
      historyLimit: limit,
      at: samples.at(-1)?.at || null,
      latest: samples.at(-1) || null,
      history: samples.slice(),
      status: !snapshot?.distributed?.configured ? "memory" : snapshot.distributed.connected ? "healthy" : "degraded"
    };
  }

  return { observe, view };
}

const monitor = createMonitor();
const watchers = new Set();
let timer = null;
let current = null;
function allowed(socket) {
  return Boolean(
    socket.connected &&
    socket.data.userId &&
    !socket.data.sessionInvalid &&
    socket.data.adminAccessVerified &&
    Date.now() < socket.data.expiresAt &&
    permissions.can(socket.data.user || { role: socket.data.role }, "cache.read")
  );
}
function sample() {
  current = monitor.observe(cache.stats());
  for (const socket of watchers) {
    if (!allowed(socket)) {
      watchers.delete(socket);
      continue;
    }
    socket.emit("cache:monitor", current);
  }
  return current;
}
function start() {
  if (timer) return;
  sample();
  timer = setInterval(() => {
    try {
      sample();
    } catch {}
  }, 5000);
  timer.unref?.();
}
function stop() {
  clearInterval(timer);
  timer = null;
  watchers.clear();
}
function snapshot() {
  return current || sample();
}
function subscribe(socket) {
  if (!allowed(socket)) throw new (require("./appError"))(403, "errors.forbidden");
  watchers.add(socket);
  return snapshot();
}
function unsubscribe(socket) {
  watchers.delete(socket);
}
module.exports = { createMonitor, snapshot, start, stop, sample, allowed, subscribe, unsubscribe };
