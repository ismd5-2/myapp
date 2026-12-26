const cache = require("./cache");
const featureFlags = require("./featureFlags");
const windowFor = require("./urlBlocklistWindow");

const namespace = "security-url-blocklist-stats";
const dayMs = 86400000;
const hourMs = 3600000;
const maxPending = 2500;
const maxFields = 2500;
const daysToKeep = 90;
const pending = new Map();
let flushing;
let lastFlushedAt = null;
let dropped = 0;
const record = `
local maxFields = tonumber(ARGV[1])
local dropped = 0
for i = 4, #ARGV, 3 do
  local field, hourField, count = ARGV[i], ARGV[i + 1], tonumber(ARGV[i + 2])
  if redis.call('HEXISTS', KEYS[1], field) == 1 or redis.call('HLEN', KEYS[1]) < maxFields then
    redis.call('HINCRBY', KEYS[1], field, count)
  else
    dropped = dropped + count
  end
  if redis.call('HEXISTS', KEYS[2], hourField) == 1 or redis.call('HLEN', KEYS[2]) < maxFields then
    redis.call('HINCRBY', KEYS[2], hourField, count)
  end
end
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3]))
return dropped
`;

function enabled() {
  const override = process.env.URL_BLOCKLIST_V2_STATS;
  if (override !== undefined) return override === "true";
  return featureFlags.enabled("url_blocklist.statistics");
}

function hit(rule, method, now = Date.now()) {
  if (!enabled() || !rule.id) return;
  const day = Math.floor(now / dayMs);
  const hour = Math.floor(now / hourMs);
  const field = JSON.stringify([rule.host, rule.id, method]);
  const key = hour + ":" + field;
  let count = pending.get(key);
  if (!count) {
    if (pending.size >= maxPending) {
      dropped++;
      return;
    }
    count = { day, field, hourField: JSON.stringify([rule.host, hour]), count: 0 };
    pending.set(key, count);
  }
  count.count++;
}

function flush() {
  if (flushing) return flushing;
  if (!pending.size || !cache.redisStatus().connected) return Promise.resolve();
  const days = new Map();
  for (const item of pending.values()) {
    let batch = days.get(item.day);
    if (!batch) days.set(item.day, (batch = []));
    batch.push(item.field, item.hourField, item.count);
  }
  pending.clear();
  flushing = (async () => {
    for (const [day, args] of days) {
      try {
        dropped += await cache.runSharedScript(
          namespace,
          record,
          [day, "hours-" + day],
          [maxFields, (dayMs / 1000) * daysToKeep, (dayMs / 1000) * 7, ...args]
        );
        lastFlushedAt = new Date();
      } catch {
        // Redis may have committed before the timeout. Replaying would double-count.
        dropped += args.filter((_, index) => index % 3 === 2).reduce((total, value) => total + value, 0);
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function overview(host, now = Date.now(), period = "7d", window = windowFor(now, period)) {
  const edge = { nginx: "unavailable", cloudflare: "unavailable" };
  const local = { lastFlushedAt, dropped, buffered: pending.size };
  if (!enabled()) return { system: { state: "disabled" }, edge };
  if (!cache.redisStatus().connected)
    return { system: { state: "unavailable", reason: "redis_unavailable", ...local }, edge };
  const today = Math.floor(now / dayMs);
  const days = Array.from({ length: 7 }, (_, index) => today - 6 + index);
  const localDays = window.timezone !== "UTC";
  const first = localDays ? Math.floor(window.days[0].start / dayMs) : today - 1;
  const hourKeys =
    localDays || window.hourly
      ? Array.from({ length: today - first + 1 }, (_, index) => "hours-" + (first + index))
      : [];
  try {
    const rows = await cache.runSharedScript(
      namespace,
      `
      local result = {}
      for _, day in ipairs(KEYS) do
        table.insert(result, redis.call('HGETALL', day))
      end
      return result
    `,
      [...days, ...hourKeys],
      []
    );
    const totals = new Map();
    const utcSeries = days.map((day, index) => {
      let count = 0;
      let sampled = false;
      const entries = rows[index];
      for (let item = 0; item < entries.length; item += 2) {
        const [itemHost, ruleId, method] = JSON.parse(entries[item]);
        if (host && host !== itemHost) continue;
        sampled = true;
        const hits = Number(entries[item + 1]);
        count += hits;
        const key = entries[item];
        const previous = totals.get(key);
        totals.set(key, { host: itemHost, ruleId, method, count: hits + (previous?.count || 0) });
      }
      return { day: new Date(day * dayMs).toISOString().slice(0, 10), count: sampled ? count : null, sampled };
    });
    const top = [...totals.values()].sort((left, right) => right.count - left.count).slice(0, 25);
    const hours = new Map();
    for (const entries of rows.slice(days.length)) {
      for (let i = 0; i < entries.length; i += 2) {
        const [itemHost, hour] = JSON.parse(entries[i]);
        if (host && host !== itemHost) continue;
        hours.set(hour, (hours.get(hour) || 0) + Number(entries[i + 1]));
      }
    }
    const interval = ({ start, end, ...label }) => {
      let count = null;
      for (let time = start; time < end && time <= now; time += hourMs) {
        const hour = time / hourMs;
        if (hours.has(hour)) count = (count ?? 0) + hours.get(hour);
      }
      return { ...label, count, sampled: count !== null };
    };
    const series = localDays ? window.days.map(interval) : utcSeries;
    const hourly = window.hourly ? window.bins.map(interval) : [];
    return { system: { state: "observed", series, hourly, top, ...local }, edge };
  } catch {
    return { system: { state: "unavailable", reason: "redis_unavailable", ...local }, edge };
  }
}

module.exports = { hit, flush, overview };
