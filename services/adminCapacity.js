"use strict";
const crypto = require("node:crypto");
const bridge = require("./adminHostBridge");
const history = require("./adminOperationHistory");
const snapshots = new Map(),
  pending = new Map(),
  trends = new Map();
let timer = null,
  collectPending = null,
  lastHeavy = new Map();
const owner = req => crypto.createHash("sha256").update(String(req.user._id)).digest("hex").slice(0, 32);
function forecast(samples, availableBytes) {
  const values = samples
    .filter(item => Number.isFinite(item.availableBytes) && Number.isFinite(item.at))
    .sort((a, b) => a.at - b.at);
  if (values.length < 12 || values.at(-1).at - values[0].at < 6 * 3600000)
    return { state: "insufficient_data", samples: values.length, minimumHours: 6 };
  const start = values[0].at,
    xs = values.map(item => (item.at - start) / 86400000),
    ys = values.map(item => item.availableBytes);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length,
    my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const denominator = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  const slope = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0) / denominator;
  return {
    state: "available",
    samples: values.length,
    growthBytesPerDay: -slope,
    daysToFull: slope < 0 ? Math.max(0, availableBytes / -slope) : null,
    method: "linear_estimate_not_guarantee",
    from: new Date(start).toISOString()
  };
}
function derive(current, previous) {
  const cpu = current.cpu?.counters?.slice(1).map(Number),
    before = previous?.cpu?.counters?.slice(1).map(Number);
  let cpuPercent = null;
  if (
    previous?.bootId === current.bootId &&
    cpu?.length &&
    before?.length === cpu.length &&
    cpu.every((x, i) => Number.isFinite(x) && x >= before[i])
  ) {
    const delta = cpu.map((x, i) => x - before[i]),
      total = delta.slice(0, 8).reduce((a, b) => a + b, 0),
      idle = (delta[3] || 0) + (delta[4] || 0);
    cpuPercent = total > 0 ? Math.max(0, Math.min(100, ((total - idle) / total) * 100)) : null;
  }
  return { ...current, cpuPercent };
}
async function collectHost(host) {
  if (pending.has(host.id)) return pending.get(host.id);
  const previous = snapshots.get(host.id);
  const promise = (async () => {
    const heavy = Date.now() - (lastHeavy.get(host.id) || 0) > 300000;
    const value = derive(await bridge.run(host.id, "snapshot", { heavy }), previous?.data);
    if (heavy) lastHeavy.set(host.id, Date.now());
    const mount = value.mounts?.find(item => item.state === "available")?.data;
    let points = trends.get(host.id);
    if (!points) {
      const [recent, hourly] = Number.isInteger(host.slot)
        ? await Promise.all(
            ["5m", "1h"].map(resolution =>
              history.page({ stream: host.slot, resolution, limit: 50 }).catch(() => ({ items: [] }))
            )
          )
        : [{ items: [] }, { items: [] }];
      points = [...recent.items, ...hourly.items]
        .filter(item => item.identity?.startsWith(value.identity + ":"))
        .map(item => ({ at: Date.parse(item.at), availableBytes: item.values.availableBytes }));
    }
    points.push({ at: Date.parse(value.measuredAt), availableBytes: mount?.availableBytes ?? null });
    if (points.length > 1440) points.shift();
    trends.set(host.id, points);
    const result = {
      host,
      state: "available",
      measuredAt: value.measuredAt,
      receivedAt: new Date().toISOString(),
      data: value,
      forecast: forecast(points, mount?.availableBytes),
      source: "forced_ssh_host_agent",
      scope: "host",
      intervalMs: 60000
    };
    snapshots.set(host.id, result);
    if (Number.isInteger(host.slot))
      await history
        .write(
          host.slot,
          {
            cpu: value.cpuPercent,
            availableBytes: mount?.availableBytes ?? null,
            memoryAvailableBytes: value.memory?.MemAvailableBytes ?? null,
            inodeUsedPercent: mount?.inodeUsedPercent ?? null
          },
          { identity: value.identity + ":" + value.bootId }
        )
        .catch(() => {});
    return result;
  })()
    .catch(() => {
      const result = {
        host,
        state: previous?.data ? "stale" : "unavailable",
        measuredAt: previous?.measuredAt || null,
        receivedAt: previous?.receivedAt || null,
        data: previous?.data || null,
        forecast: previous?.forecast || { state: "insufficient_data" },
        source: "forced_ssh_host_agent",
        scope: "host",
        intervalMs: 60000
      };
      snapshots.set(host.id, result);
      return result;
    })
    .finally(() => pending.delete(host.id));
  pending.set(host.id, promise);
  return promise;
}
async function collectOnce() {
  const hosts = (await bridge.list({ includeFleet: true })).filter(host => host.enabled);
  const ids = new Set(hosts.map(host => host.id));
  for (const id of snapshots.keys())
    if (!ids.has(id)) {
      snapshots.delete(id);
      trends.delete(id);
      lastHeavy.delete(id);
    }
  // Two bounded SSH connections for the entire dashboard fleet, not per viewer.
  for (let i = 0; i < hosts.length; i += 2) await Promise.all(hosts.slice(i, i + 2).map(collectHost));
}
function collect() {
  if (collectPending) return collectPending;
  collectPending = collectOnce().finally(() => {
    collectPending = null;
  });
  return collectPending;
}
async function snapshot({ includeFleet = false } = {}) {
  const hosts = await bridge.list({ includeFleet });
  return {
    measuredAt: new Date().toISOString(),
    items: hosts.map(host => {
      const value = snapshots.get(host.id);
      if (!value) return { host, state: host.configured ? "unavailable" : "not_configured", data: null };
      return {
        ...value,
        host,
        state: Date.now() - Date.parse(value.measuredAt) > 180000 && value.state === "available" ? "stale" : value.state
      };
    }),
    policy: {
      minimumDiskReserveBytes: 1073741824,
      minimumMemoryReserveBytes: 268435456,
      fallbackBuildBytes: 2147483648,
      buildPeakEvidence: "insufficient_data",
      history: history.budget(),
      noAutomaticCleanup: true
    }
  };
}
async function act(req, host, action, input) {
  const payload = { ...input, owner: owner(req) };
  if (action === "capacity-reserve") payload.id ||= crypto.randomBytes(16).toString("hex");
  const result = await bridge.run(host, action, payload);
  await require("./audit").record(req, {
    action: "operations." + action,
    resource: "host",
    target: host,
    metadata: {
      receiptId: result.id,
      objects: action === "cleanup-execute" ? input.objects : undefined,
      purpose: input.purpose,
      diskBytes: input.diskBytes,
      memoryBytes: input.memoryBytes
    }
  });
  return result;
}
function start() {
  if (timer || (process.env.VPS_NODE_ID && process.env.VPS_FLEET_PRIMARY !== "true")) return;
  collect().catch(() => {});
  timer = setInterval(() => collect().catch(() => {}), 60000);
  timer.unref?.();
}
function stop() {
  clearInterval(timer);
  timer = null;
  lastHeavy.clear();
  snapshots.clear();
  trends.clear();
}
module.exports = { start, stop, snapshot, collect, collectHost, act, owner, derive, forecast };
