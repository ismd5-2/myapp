const { createHash } = require("node:crypto");
const cache = require("./cache");

const WINDOW_MS = 10 * 60_000;
const THRESHOLD = 11;
const REDIS_LIMIT = 50_000;
const LOCAL_LIMIT = 2_000;
const CLAIM_RETRY_MS = 10_000;
const DEFAULT_REDIS_DEADLINE_MS = 200;

function deadline(value) {
  const milliseconds = Number(value);
  return Number.isInteger(milliseconds) && milliseconds >= 50 && milliseconds <= 400
    ? milliseconds
    : DEFAULT_REDIS_DEADLINE_MS;
}

const increment = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
local id = ARGV[1]
local ttl, max, threshold, retry = tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local expired = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, 64)
if #expired > 0 then
  redis.call('HDEL', KEYS[2], unpack(expired))
  redis.call('ZREM', KEYS[1], unpack(expired))
end
local expires = tonumber(redis.call('ZSCORE', KEYS[1], id))
local hits, claimed = 0, 0
if expires and expires > now then
  local state = redis.call('HGET', KEYS[2], id)
  if state then
    local count, untilTime = string.match(state, '^(%d+):(%d+)$')
    hits, claimed = tonumber(count), tonumber(untilTime)
  end
else
  if not expires and redis.call('ZCARD', KEYS[1]) >= max then return 0 end
  redis.call('ZADD', KEYS[1], now + ttl, id)
end
hits = math.min(hits + 1, threshold)
local claim = hits >= threshold and claimed <= now
if claim then claimed = now + retry end
redis.call('HSET', KEYS[2], id, hits .. ':' .. claimed)
redis.call('PEXPIRE', KEYS[1], ttl)
redis.call('PEXPIRE', KEYS[2], ttl)
if claim then return 2 end
return 1
`;

function createCounter({
  execute = cache.runSharedScript,
  clock = Date.now,
  localLimit = LOCAL_LIMIT,
  deadlineMs = deadline(process.env.URL_BLOCKLIST_COUNTER_REDIS_TIMEOUT_MS)
} = {}) {
  const local = new Map();
  let source = "unmeasured";
  let lastChangedAt = null;
  let retryRedisAt = 0;
  let consecutiveFailures = 0;
  let recoveryProbe = false;
  let inFlight = 0;
  let dropped = 0;
  const diagnostics = { redisAttempts: 0, redisTimeouts: 0, redisErrors: 0, lastRedisMs: 0, localHits: 0 };

  function setSource(next, now) {
    if (next !== source) lastChangedAt = new Date(now);
    source = next;
  }

  function localIncrement(id, now) {
    // Entries are stored in expiry order since each new window has the same TTL.
    for (const [key, entry] of local) {
      if (entry.expiresAt > now) break;
      local.delete(key);
    }
    let entry = local.get(id);
    if (!entry) {
      if (local.size >= localLimit) {
        dropped += 1;
        return false;
      }
      entry = { count: 0, expiresAt: now + WINDOW_MS, retryAt: 0 };
      local.set(id, entry);
    }
    entry.count = Math.min(entry.count + 1, THRESHOLD);
    if (entry.count < THRESHOLD || entry.retryAt > now) return false;
    entry.retryAt = now + CLAIM_RETRY_MS;
    return true;
  }

  return {
    async hit(ip) {
      const now = clock();
      const id = createHash("sha256").update(ip).digest("base64url");
      if (inFlight >= 128) {
        dropped += 1;
        return false;
      }
      if (now >= retryRedisAt && !recoveryProbe) {
        const started = performance.now();
        const recovering = consecutiveFailures > 0;
        if (recovering) recoveryProbe = true;
        diagnostics.redisAttempts++;
        inFlight += 1;
        try {
          const result = await execute(
            "security-sensitive-path",
            increment,
            ["expires", "counts"],
            [id, WINDOW_MS, REDIS_LIMIT, THRESHOLD, CLAIM_RETRY_MS],
            { deadlineMs }
          );
          retryRedisAt = 0;
          consecutiveFailures = 0;
          if (source !== "redis") local.clear();
          setSource("redis", now);
          if (result === 0) dropped += 1;
          return result === 2;
        } catch (error) {
          const timedOut = error?.code === "CACHE_REDIS_TIMEOUT" || error?.name === "AbortError";
          if (timedOut) diagnostics.redisTimeouts++;
          else diagnostics.redisErrors++;
          consecutiveFailures = Math.min(consecutiveFailures + 1, 6);
          const backoff = timedOut ? Math.min(1000, 50 * 2 ** (consecutiveFailures - 1)) : 1000;
          retryRedisAt = Math.max(retryRedisAt, clock() + backoff);
        } finally {
          diagnostics.lastRedisMs = Math.round(performance.now() - started);
          inFlight -= 1;
          if (recovering) recoveryProbe = false;
        }
      }
      setSource("local", now);
      diagnostics.localHits++;
      return localIncrement(id, now);
    },
    status: () => ({ source, lastChangedAt, dropped, localWindows: local.size, deadlineMs, ...diagnostics })
  };
}

module.exports = { ...createCounter(), createCounter };
