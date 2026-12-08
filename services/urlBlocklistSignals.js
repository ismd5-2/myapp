const { createHash, randomUUID } = require("node:crypto");
const cache = require("./cache");
const { signature } = require("./urlBlocklistAutomation");

const namespace = "security-url-blocklist-signals";
const keys = ["due", "entries", "dead", "discarded", "claims", "review"];
const redisTime = `
local t = redis.call('TIME')
local now = t[1] * 1000 + math.floor(t[2] / 1000)
`;

const push = `
local now, ttl, capacity = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local rejected = 0
for i = 4, #ARGV, 2 do
  local id, payload = ARGV[i], ARGV[i + 1]
  if not redis.call('ZSCORE', KEYS[1], id) then
    if redis.call('ZCARD', KEYS[1]) >= capacity then
      rejected = rejected + 1
    else
      redis.call('HSET', KEYS[2], id, payload)
      redis.call('ZADD', KEYS[1], now, id)
    end
  end
end
redis.call('PEXPIRE', KEYS[1], ttl)
redis.call('PEXPIRE', KEYS[2], ttl)
if rejected > 0 then
  redis.call('INCRBY', KEYS[4], rejected)
  redis.call('PEXPIRE', KEYS[4], ttl)
end
return rejected
`;
const claim =
  redisTime +
  `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, ARGV[1])
local rows = {}
for _, id in ipairs(ids) do
  local payload = redis.call('HGET', KEYS[2], id)
  if payload then
    table.insert(rows, id)
    table.insert(rows, payload)
    redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), id)
    redis.call('HSET', KEYS[5], id, ARGV[2])
  else
    redis.call('ZREM', KEYS[1], id)
    redis.call('HDEL', KEYS[5], id)
    redis.call('ZREM', KEYS[6], id)
  end
end
if #rows > 0 then redis.call('PEXPIRE', KEYS[5], ARGV[4]) end
return rows
`;
const complete =
  redisTime +
  `
local untilTime = tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]))
if not untilTime or untilTime <= now or redis.call('HGET', KEYS[5], ARGV[1]) ~= ARGV[2] then return 0 end
redis.call('HDEL', KEYS[5], ARGV[1])
redis.call('ZREM', KEYS[6], ARGV[1])
if ARGV[4] ~= '' then
  redis.call('HSET', KEYS[2], ARGV[1], ARGV[4])
  redis.call('ZADD', KEYS[1], ARGV[3], ARGV[1])
  if ARGV[7] == '1' then
    redis.call('ZADD', KEYS[6], ARGV[3], ARGV[1])
    redis.call('PEXPIRE', KEYS[6], ARGV[6])
  end
else
  redis.call('HDEL', KEYS[2], ARGV[1])
  redis.call('ZREM', KEYS[1], ARGV[1])
  if ARGV[5] ~= '' then
    redis.call('LPUSH', KEYS[3], ARGV[5])
    redis.call('LTRIM', KEYS[3], 0, 99)
    redis.call('PEXPIRE', KEYS[3], ARGV[6])
  end
end
return 1
`;

const reviewRows =
  redisTime +
  `
local generations = cjson.decode(ARGV[1])
local ids = redis.call('ZRANGEBYSCORE', KEYS[6], '(' .. now, '+inf', 'LIMIT', 0, 1000)
local rows = {}
for _, id in ipairs(ids) do
  local payload = redis.call('HGET', KEYS[2], id)
  if payload then
    local signal = cjson.decode(payload)
    if generations[signal.host] == signal.generation then
      table.insert(rows, id)
      table.insert(rows, payload)
      if #rows == 200 then break end
    end
  end
end
return rows
`;

const reviewItem =
  redisTime +
  `
local expiry = tonumber(redis.call('ZSCORE', KEYS[6], ARGV[1]))
if not expiry or expiry <= now then return nil end
return redis.call('HGET', KEYS[2], ARGV[1])
`;

const decideReview =
  redisTime +
  `
local expiry = tonumber(redis.call('ZSCORE', KEYS[6], ARGV[1]))
if not expiry or expiry <= now or redis.call('HGET', KEYS[2], ARGV[1]) ~= ARGV[2] then return 0 end
local signal = cjson.decode(ARGV[2])
signal.waitingReview = nil
if ARGV[3] == 'approve' then
  signal.approvedBy = ARGV[4]
  signal.due = now
else
  signal.rejected = true
  signal.due = expiry
end
redis.call('HSET', KEYS[2], ARGV[1], cjson.encode(signal))
redis.call('ZADD', KEYS[1], signal.due, ARGV[1])
redis.call('ZREM', KEYS[6], ARGV[1])
return 1
`;

const schedule =
  redisTime +
  `
if ARGV[1] == '0' and redis.call('ZCOUNT', KEYS[1], '-inf', now) == 0 then return nil end
return redis.call('SET', KEYS[2], '1', 'NX', 'PX', '4500')
`;

const metrics =
  redisTime +
  `
local entries = redis.call('ZCARD', KEYS[1])
local due = redis.call('ZCOUNT', KEYS[1], '-inf', now)
local discarded = tonumber(redis.call('GET', KEYS[4]) or '0')
local failures = redis.call('LRANGE', KEYS[3], 0, 4)
return {entries, due, discarded, redis.call('LLEN', KEYS[3]), failures, redis.call('ZCOUNT', KEYS[6], '(' .. now, '+inf')}
`;

function createQueue({
  execute = cache.runSharedScript,
  clock = Date.now,
  ttl = 3600000,
  leaseMs = 30000,
  localLimit = 100,
  sharedLimit = 1000
} = {}) {
  const pending = new Map();
  let dropped = 0;
  let flushPending;

  function record(signal) {
    const id = createHash("sha256")
      .update(signature(signal) + ":" + signal.generation)
      .digest("hex");
    if (pending.has(id)) return;
    if (pending.size >= localLimit) {
      dropped += 1;
      return;
    }
    const now = clock();
    pending.set(id, { ...signal, expiresAt: now + ttl, attempt: 0, due: now });
  }

  function flush() {
    if (flushPending) return flushPending;
    const now = clock();
    const batch = [...pending].filter(([id, signal]) => {
      if (signal.expiresAt > now) return true;
      pending.delete(id);
      dropped += 1;
      return false;
    });
    if (!batch.length) return Promise.resolve();
    flushPending = execute(namespace, push, keys, [
      now,
      ttl,
      sharedLimit,
      ...batch.flatMap(([id, value]) => [id, JSON.stringify(value)])
    ])
      .then(rejected => {
        for (const [id] of batch) pending.delete(id);
        dropped += rejected;
      })
      .finally(() => {
        flushPending = null;
      });
    return flushPending;
  }

  function retry(signal, now, reason) {
    const attempt = signal.attempt + 1;
    const due = now + Math.min(300000, 5000 * 2 ** attempt);
    if (attempt >= 8 || due >= signal.expiresAt) return { dead: { reason, at: now } };
    return { next: { ...signal, attempt, due } };
  }

  async function consume(work, guard, shared) {
    const now = clock();
    const token = shared ? randomUUID() : null;
    const batch = [];
    guard.assert();
    if (shared) {
      const rows = await execute(namespace, claim, keys, [10, token, leaseMs, ttl]);
      for (let i = 0; i < rows.length; i += 2) batch.push([rows[i], JSON.parse(rows[i + 1])]);
    } else {
      for (const [id, row] of pending) {
        if (row.due <= now) batch.push([id, row]);
        if (batch.length === 10) break;
      }
    }
    for (const [id, signal] of batch) {
      guard.assert();
      const startedAt = clock();
      let result;
      try {
        if (!signal.rejected)
          result = startedAt >= signal.expiresAt ? { dead: { reason: "expired", at: startedAt } } : await work(signal);
      } catch (error) {
        const reason = error.i18nKey || "temporarily_unavailable";
        if (error.code === "operation_lock_busy") break;
        result =
          [400, 403, 404].includes(error.statusCode) || reason === "url_blocklist.unsupported_edge_rule"
            ? { dead: { reason, at: startedAt } }
            : retry(signal, startedAt, reason);
      }
      guard.assert();
      if (shared) {
        const applied = await execute(namespace, complete, keys, [
          id,
          token,
          result?.next?.due || 0,
          JSON.stringify(result?.next) || "",
          JSON.stringify(result?.dead) || "",
          ttl,
          result?.next?.waitingReview ? 1 : 0
        ]);
        if (applied !== 1) break;
      } else if (result?.next) {
        pending.set(id, result.next);
      } else {
        if (result?.dead) dropped += 1;
        pending.delete(id);
      }
    }
  }

  const status = () => ({ localBuffered: pending.size, localDropped: dropped });

  async function snapshot() {
    try {
      const [backlog, due, discarded, deadCount, failures, waitingReview] = await execute(
        namespace,
        metrics,
        keys,
        [],
        {
          deadlineMs: 100
        }
      );
      return {
        ...status(),
        state: "observed",
        backlog,
        due,
        discarded,
        deadCount,
        waitingReview,
        failures: failures.map(row => JSON.parse(row))
      };
    } catch {
      return { ...status(), state: "unavailable" };
    }
  }

  async function listReview(generations) {
    const rows = await execute(namespace, reviewRows, keys, [JSON.stringify(generations)], { deadlineMs: 150 });
    const items = [];
    for (let i = 0; i < rows.length; i += 2) {
      const { host, path, method, generation, expiresAt } = JSON.parse(rows[i + 1]);
      items.push({ id: rows[i], host, path, method, generation, expiresAt });
    }
    return items;
  }

  async function getReview(id) {
    const raw = await execute(namespace, reviewItem, keys, [id], { deadlineMs: 150 });
    return raw ? { raw, signal: JSON.parse(raw) } : null;
  }

  async function decide(id, raw, decision, actor) {
    return (await execute(namespace, decideReview, keys, [id, raw, decision, actor], { deadlineMs: 150 })) === 1;
  }

  const acquireSchedule = hasWork => execute(namespace, schedule, ["due", "schedule"], [hasWork ? 1 : 0]);

  return { record, flush, consume, status, snapshot, listReview, getReview, decide, acquireSchedule };
}

module.exports = { namespace, ...createQueue(), createQueue };
