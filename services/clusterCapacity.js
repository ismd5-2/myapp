const os = require("node:os");
const mongoose = require("mongoose");
const Node = require("../models/ClusterCapacityNode");
const Sample = require("../models/ClusterCapacitySample");
const Coordinator = require("../models/ClusterCapacityCoordinator");
const realtimeCluster = require("./realtimeCluster");
const sloBudget = require("./sloBudget");
const STALE_MS = 150000;
const MAX_NODES = 64;
// Upper-bound histogram: fixed memory, mergeable counts, no averages of percentiles.
const BOUNDS = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  400,
  800,
  1200,
  2000,
  3000,
  5000,
  10000,
  30000,
  60000,
  120000,
  Number.MAX_VALUE
];

function percentile(histogram, pct) {
  const total = histogram.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const target = Math.ceil((total * pct) / 100);
  let count = 0;
  for (let i = 0; i < BOUNDS.length; i++) {
    count += histogram[i] || 0;
    if (count >= target) return i === BOUNDS.length - 1 ? null : BOUNDS[i];
  }
  return null;
}

function aggregate(nodes, local, now = Date.now(), expectedNodes = Number(process.env.CLUSTER_EXPECTED_NODES) || 1) {
  const observed = nodes.slice(0, MAX_NODES);
  const fresh = observed.filter(item => {
    const age = now - Date.parse(item.measuredAt);
    return age >= 0 && age <= STALE_MS;
  });
  const active = fresh.map(item => item.summary);
  const slo = {};
  for (const name of Object.keys(local.slo)) {
    const policy = local.settings.slo[name];
    // Rolling deploy: older node snapshots do not contain newly added API4 BFF SLO groups.
    const values = active.map(item => item.slo?.[name]).filter(Boolean);
    const histogram = BOUNDS.map((_, i) => values.reduce((sum, item) => sum + (item.histogram?.[i] || 0), 0));
    const samples = values.reduce((sum, item) => sum + item.samples, 0);
    const errors = values.reduce((sum, item) => sum + item.errors, 0);
    const errorRatePct = samples ? Math.round((errors / samples) * 10000) / 100 : 0;
    const latency = {
      p50Ms: percentile(histogram, 50),
      p95Ms: percentile(histogram, 95),
      p99Ms: percentile(histogram, 99)
    };
    const overflow = histogram.at(-1) > 0;
    const enough = samples >= local.settings.minSamples;
    slo[name] = {
      name,
      inFlight: values.every(item => Number.isFinite(item.inFlight))
        ? values.reduce((sum, item) => sum + item.inFlight, 0)
        : null,
      histogram,
      serverErrors: values.reduce((sum, item) => sum + (item.serverErrors || 0), 0),
      throttled: values.reduce((sum, item) => sum + (item.throttled || 0), 0),
      timeouts: values.reduce((sum, item) => sum + (item.timeouts || 0), 0),
      counterCoverage: values.length === active.length && values.every(item => item.counterCoverage === true),
      samples,
      errors,
      errorRatePct,
      availabilityPct: samples ? 100 - errorRatePct : null,
      ratePerSecond: Math.round(values.reduce((sum, item) => sum + item.ratePerSecond, 0) * 100) / 100,
      latency,
      policy,
      overflow,
      status: enough
        ? (latency.p95Ms ?? (overflow ? Infinity : 0)) > policy.p95Ms ||
          errorRatePct > Math.min(policy.errorRatePct, 100 - policy.targetPct)
          ? "breach"
          : "healthy"
        : "insufficient"
    };
  }
  const maximum = read => {
    const values = active.map(read).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  };
  expectedNodes =
    Number.isInteger(expectedNodes) && expectedNodes >= 1 && expectedNodes <= MAX_NODES ? expectedNodes : 1;
  const missing = Math.max(0, expectedNodes - active.length);
  const limited = nodes.length > MAX_NODES;
  const degraded = active.some(
    item =>
      item.clusterTransport?.configured &&
      (!item.clusterTransport.connected ||
        ["pending", "running", "failed"].includes(item.clusterTransport.resyncStatus))
  );
  const versions = new Set(active.map(item => item.release.releaseSha || item.release.coreVersion));
  const capacity = {
    ...local.capacity,
    requestRatePerSecond:
      Math.round(active.reduce((sum, item) => sum + item.capacity.requestRatePerSecond, 0) * 100) / 100,
    socketConnections: active.reduce((sum, item) => sum + item.capacity.socketConnections, 0),
    eventLoop: { ...local.capacity.eventLoop, p95Ms: maximum(item => item.capacity.eventLoop.p95Ms) },
    process: {
      ...local.capacity.process,
      cpuPct: maximum(item => item.capacity.process.cpuPct),
      memoryUsedPct: maximum(item => item.capacity.process.memoryUsedPct),
      rssMb: maximum(item => item.capacity.process.rssMb),
      heapUsedMb: maximum(item => item.capacity.process.heapUsedMb)
    }
  };
  const healthy = !(missing || limited || degraded || versions.size > 1);
  return {
    ...local,
    slo,
    capacity,
    errorBudget: sloBudget.mergeBucket(active, local.errorBudget, healthy),
    cluster: {
      expectedNodes,
      activeNodes: active.length,
      missingNodes: missing,
      limited,
      staleAfterSeconds: STALE_MS / 1000,
      status: healthy ? "healthy" : "degraded",
      latencyMethod: "histogram-upper-bound",
      sharedBacklog: "single-mongodb-read",
      processMetric: "maximum-per-node",
      nodes: observed.map(item => ({
        instanceId: item._id || item.instanceId,
        measuredAt: item.measuredAt,
        state: fresh.includes(item) ? "active" : "stale",
        label: item.summary.label,
        release: item.summary.release,
        capacity: item.summary.capacity,
        transport: item.summary.clusterTransport,
        slo: Object.fromEntries(
          Object.entries(item.summary.slo).map(([key, value]) => {
            const { histogram, ...summary } = value;
            return [key, summary];
          })
        )
      }))
    }
  };
}

function localValue(value) {
  const {
    configured,
    driver,
    status,
    connected,
    instanceId,
    published,
    received,
    errors,
    rateLimitHits,
    resyncStatus,
    lastResyncAt
  } = realtimeCluster.stats();
  return {
    ...value,
    nodeId: require("./runtimeIdentity").nodeId(),
    label: String(process.env.CLUSTER_NODE_LABEL || os.hostname()).slice(0, 100),
    release: require("./releaseIdentity").current(),
    clusterTransport: {
      configured,
      driver,
      status,
      connected,
      instanceId,
      published,
      received,
      errors,
      rateLimitHits,
      resyncStatus,
      lastResyncAt
    }
  };
}

async function snapshot(local) {
  const value = localValue(local);
  const measuredAt = new Date(value.measuredAt);
  if (mongoose.connection.readyState === 1) {
    try {
      await Node.updateOne(
        { _id: realtimeCluster.instanceId },
        { $set: { measuredAt, summary: value } },
        { upsert: true, maxTimeMS: 1500 }
      );
      const nodes = await Node.find({ measuredAt: { $gte: new Date(Date.now() - 86400000) } })
        .sort({ measuredAt: -1 })
        .limit(MAX_NODES + 1)
        .maxTimeMS(1500)
        .lean();
      return aggregate(nodes, value);
    } catch {}
  }
  const snapshot = aggregate([{ _id: realtimeCluster.instanceId, measuredAt, summary: value }], value);
  snapshot.cluster.status = "degraded";
  snapshot.cluster.localOnly = true;
  snapshot.errorBudget = null;
  return snapshot;
}

async function persist(local) {
  const measuredAt = new Date(local.measuredAt);
  const bucket = new Date(Math.floor(measuredAt.getTime() / 300000) * 300000);
  await Sample.updateOne(
    { instanceId: realtimeCluster.instanceId, bucket },
    { $set: { measuredAt, summary: localValue(local) } },
    { upsert: true }
  );
}

async function coordinator(now = new Date()) {
  try {
    return await Coordinator.findOneAndUpdate(
      {
        _id: "slo",
        $or: [{ owner: realtimeCluster.instanceId }, { leaseUntil: { $lte: now } }, { leaseUntil: { $exists: false } }]
      },
      { $set: { owner: realtimeCluster.instanceId, leaseUntil: new Date(now.getTime() + 120000) } },
      { upsert: true, returnDocument: "after" }
    ).lean();
  } catch (error) {
    if (error.code === 11000) return null;
    throw error;
  }
}

async function saveBreaches(breaches) {
  return Coordinator.updateOne(
    { _id: "slo", owner: realtimeCluster.instanceId, leaseUntil: { $gt: new Date() } },
    { $set: { breaches: Object.fromEntries(breaches) } }
  );
}

async function init() {
  await Promise.all([Node.init(), Sample.init(), Coordinator.init()]);
}
module.exports = { BOUNDS, STALE_MS, aggregate, percentile, snapshot, persist, coordinator, saveBreaches, init };
