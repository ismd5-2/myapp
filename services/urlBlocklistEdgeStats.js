const Delivery = require("../models/UrlBlocklistDelivery");
const provider = require("./cloudflareDefense");
const bridge = require("./adminHostBridge");

const hourMs = 3600000;
const dayMs = 24 * hourMs;
const ttl = 5 * 60000;
const nginxTtl = 30000;
const nginxFreshnessSeconds = 90;
const cached = new Map();
const missing = { state: "unavailable" };

function windowFor(now, period) {
  const hourly = period === "24h";
  const currentHour = Math.floor(now / hourMs) * hourMs;
  const start = hourly ? currentHour - 23 * hourMs : Math.floor(now / dayMs) * dayMs - 6 * dayMs;
  return { hourly, start, end: now, step: hourly ? hourMs : dayMs };
}

function summarize(window, sources, estimated = false) {
  const { start, end, step, hourly } = window;
  const points = [];
  for (let time = start; time <= end; time += step) {
    const samples = sources.map(source => source?.get(time));
    const observed = samples.length > 0 && samples.every(count => count !== undefined);
    points.push({
      [hourly ? "hour" : "day"]: new Date(time).toISOString().slice(0, hourly ? undefined : 10),
      count: observed ? samples.reduce((sum, count) => sum + count, 0) : null,
      sampled: observed
    });
  }
  if (!points.some(point => point.sampled)) return missing;
  return {
    state: points.every(point => point.sampled) ? "observed" : "partial",
    [hourly ? "hourly" : "series"]: points,
    estimated
  };
}

function remember(key, now, work, duration = ttl) {
  const previous = cached.get(key);
  if (previous && previous.until > now) return previous.value;
  if (cached.size >= 128) cached.delete(cached.keys().next().value);
  const value = work().catch(() => null);
  cached.set(key, { value, until: now + duration });
  return value;
}

function ownedIds(delivery) {
  if (!delivery?.owner || delivery.state !== "configured" || delivery.pending) return [];
  return [
    ...new Set(
      (delivery.observed?.rules || [])
        .filter(
          rule =>
            /^[a-f0-9]{32}$/.test(rule.id || "") &&
            rule.ref?.startsWith(delivery.owner + "_") &&
            rule.enabled !== false &&
            rule.action === "block"
        )
        .map(rule => rule.id)
    )
  ].sort();
}

async function cloudflareBuckets(zone, host, ids, window) {
  const { start, end, step } = window;
  const timestamp = value => JSON.stringify(new Date(value).toISOString());
  const limit = 169;
  const body = {
    query: `query BlocklistCounts($zone: string) { viewer { zones(filter:{zoneTag:$zone}) {
      firewallEventsAdaptiveByTimeGroups(filter:{datetime_geq:${timestamp(start)},datetime_lt:${timestamp(end)},
        clientRequestHTTPHost:${JSON.stringify(host)},action:"block",ruleId_in:${JSON.stringify(ids)}},
        limit:${limit},orderBy:[datetimeHour_ASC]) { count dimensions { datetimeHour } }
    } } }`,
    variables: { zone }
  };
  if (provider.settings().zoneId !== zone) return null;
  const data = await provider.request("/graphql", { method: "POST", body });
  const groups = data.viewer?.zones?.[0]?.firewallEventsAdaptiveByTimeGroups;
  if (!Array.isArray(groups) || groups.length >= limit || provider.settings().zoneId !== zone) return null;
  const counts = new Map();
  for (let time = start; time <= end; time += step) counts.set(time, 0);
  const seen = new Set();
  for (const { count, dimensions } of groups) {
    const hour = Date.parse(dimensions?.datetimeHour);
    if (!Number.isSafeInteger(count) || count < 0 || hour < start || hour >= end || hour % hourMs || seen.has(hour))
      return null;
    const bucket = Math.floor(hour / step) * step;
    if (!counts.has(bucket)) return null;
    counts.set(bucket, counts.get(bucket) + count);
    seen.add(hour);
  }
  return counts;
}

async function cloudflare(hosts, now, period) {
  const connection = provider.settings();
  if (!hosts.length || !connection.enabled || !connection.hasToken || !/^[a-f0-9]{32}$/.test(connection.zoneId))
    return missing;
  const window = windowFor(now, period);
  try {
    const deliveries = await Delivery.find({ _id: { $in: hosts.map(host => "cloudflare:" + host) } })
      .select("target owner state pending observed")
      .lean()
      .maxTimeMS(1500);
    const sources = await Promise.all(
      hosts.map(host => {
        const delivery = deliveries.find(row => row._id === "cloudflare:" + host && row.target === connection.zoneId);
        const ids = ownedIds(delivery);
        if (!ids.length) return null;
        const key = JSON.stringify([connection.zoneId, host, ids, period, window.start]);
        return remember(key, now, () => cloudflareBuckets(connection.zoneId, host, ids, window));
      })
    );
    return summarize(window, sources, true);
  } catch {
    return missing;
  }
}

function nginxSample(delivery, now) {
  const key = JSON.stringify([
    "nginx",
    delivery.target,
    delivery.site,
    delivery.verified,
    delivery.observed?.effectiveRevision,
    delivery.observed?.digest
  ]);
  return remember(
    key,
    now,
    () => bridge.run(delivery.target, "nginx-blocklist-counts", { site: delivery.site }),
    nginxTtl
  );
}

async function nginxVerification(delivery, now = Date.now()) {
  if (delivery.state !== "configured" || delivery.pending) return null;
  const effectiveRevision = delivery.observed?.effectiveRevision ?? delivery.verified;
  const unavailable = { state: "unavailable", effectiveRevision };
  const expectedDigest = delivery.observed?.digest;
  if (!Number.isSafeInteger(effectiveRevision) || !/^[a-f0-9]{64}$/.test(expectedDigest || "")) return unavailable;
  const result = (await nginxSample(delivery, now))?.configuration;
  const checkedAt = result?.checkedAt;
  const receivedAt = Date.now();
  if (
    !Number.isSafeInteger(checkedAt) ||
    Math.abs(receivedAt / 1000 - checkedAt) > nginxFreshnessSeconds ||
    (delivery.checkedAt && checkedAt * 1000 + 999 < new Date(delivery.checkedAt).getTime())
  )
    return unavailable;
  const evidence = { effectiveRevision, checkedAt: new Date(checkedAt * 1000) };
  if (["missing", "invalid"].includes(result.state)) return { ...evidence, state: "drift" };
  if (result.state !== "observed" || !Number.isSafeInteger(result.revision) || !/^[a-f0-9]{64}$/.test(result.digest))
    return unavailable;
  const worker = result.worker;
  const workerRevision = Number.isSafeInteger(worker?.revision) ? worker.revision : null;
  const mismatch =
    result.digest !== expectedDigest ||
    result.revision !== effectiveRevision ||
    (typeof worker?.blocked === "boolean" && (!worker.blocked || workerRevision !== effectiveRevision));
  return {
    ...evidence,
    fileRevision: result.revision,
    workerRevision,
    state: mismatch ? "drift" : worker?.blocked === true ? "verified" : "unavailable"
  };
}

async function nginxVerifications(deliveries) {
  const targets = deliveries.filter(row => row.layer === "nginx" && row.state === "configured" && !row.pending);
  if (targets.length > 100) return new Map(targets.map(row => [row._id, { state: "unavailable" }]));
  const evidence = await Promise.all(targets.map(row => nginxVerification(row)));
  return new Map(targets.map((row, index) => [row._id, evidence[index]]));
}

async function nginxBuckets(delivery, window) {
  const result = await nginxSample(delivery, window.end);
  if (
    !Number.isSafeInteger(result?.asOf) ||
    Math.abs(Date.now() / 1000 - result.asOf) > nginxFreshnessSeconds ||
    !result.hours ||
    typeof result.hours !== "object" ||
    Object.keys(result.hours).length > 168
  )
    return null;
  const counts = new Map();
  for (const [hour, count] of Object.entries(result.hours)) {
    if (!/^[0-9]{6,8}$/.test(hour) || !Number.isSafeInteger(count) || count < 1) return null;
    const time = Math.floor((Number(hour) * hourMs) / window.step) * window.step;
    if (time < window.start || time > window.end) continue;
    counts.set(time, (counts.get(time) || 0) + count);
  }
  return counts;
}

async function nginx(hosts, now, period) {
  if (!hosts.length) return missing;
  const window = windowFor(now, period);
  try {
    const deliveries = await Delivery.find({ layer: "nginx", site: { $in: hosts } })
      .select("target site state pending verified observed")
      .limit(101)
      .lean()
      .maxTimeMS(1500);
    if (deliveries.length > 100 || !hosts.every(host => deliveries.some(row => row.site === host))) return missing;
    const sources = await Promise.all(
      deliveries.map(row => {
        if (row.state !== "configured" || row.pending || !Number.isSafeInteger(row.verified)) return null;
        return nginxBuckets(row, window);
      })
    );
    if (sources.some(source => source === null)) return missing;
    const result = summarize(window, sources);
    return result.state === "unavailable" ? { state: "empty" } : result;
  } catch {
    return missing;
  }
}

module.exports = { cloudflare, nginx, nginxVerifications };
