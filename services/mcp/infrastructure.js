"use strict";
const { z } = require("zod");
const { num, time, ref, flag, empty, number, iso, stale, trendSchema, trend } = require("./metrics");
const fleet = ["loadbalancer.read", "vps.inspect"],
  metrics = [...fleet, "capacity.read"];
const eligible = r => r.role === "app" && r.state === "active" && !r.maintenance && !r.stale && r.ready === true;
function maintenance(rows, target) {
  const node = rows.find(n => n.ref === target);
  if (!node || node.role !== "app") return null;
  const other = rows.filter(r => r.ref !== target && r.environment === node.environment && eligible(r)).length;
  return { ref: target, otherReady: other, wouldDrainLast: other === 0, reviewRequired: true, sourceStale: node.stale };
}
async function reporters() {
  return require("../../models/ClusterCapacityNode")
    .find({})
    .sort({ measuredAt: -1 })
    .limit(65)
    .select("measuredAt summary.slo.api")
    .maxTimeMS(1200)
    .lean();
}
function install(add, { nodes, digest, tools }) {
  add(
    "loadbalancer_status",
    fleet,
    "Read eligible app nodes by environment using fresh routing data only.",
    empty,
    z.strictObject({
      items: z
        .array(
          z.strictObject({
            environment: z.enum(["production", "staging", "test"]),
            eligible: num,
            maintenance: num,
            unknown: num
          })
        )
        .max(3),
      limited: flag
    }),
    async (u, a, now) => {
      const rows = await nodes(now);
      return {
        items: ["production", "staging", "test"].flatMap(environment => {
          const group = rows.filter(r => r.environment === environment && r.role === "app");
          return group.length
            ? [
                {
                  environment,
                  eligible: group.filter(eligible).length,
                  maintenance: group.filter(r => r.maintenance).length,
                  unknown: group.filter(r => r.ready === null).length
                }
              ]
            : [];
        }),
        limited: rows.length >= 64
      };
    }
  );
  add(
    "vps_maintenance_preview",
    fleet,
    "Other eligible app nodes in the same environment. Never changes traffic.",
    z.strictObject({ nodeRef: ref }),
    z.strictObject({ ref, otherReady: num, wouldDrainLast: flag, reviewRequired: z.literal(true), sourceStale: flag }),
    async (u, a, now) => maintenance(await nodes(now), a.nodeRef)
  );
  add(
    "loadbalancer_traffic",
    metrics,
    "API window samples by capacity reporter. Share covers fresh samples only, not unique visitors.",
    empty,
    z.strictObject({
      limited: flag,
      items: z
        .array(z.strictObject({ ref, at: time, stale: flag, samples: num, errors: num, sharePct: num, p95Ms: num }))
        .max(64)
    }),
    async (u, a, now) => {
      const rows = await reporters();
      const items = rows.slice(0, 64).map(r => {
        const old = stale(r.measuredAt, now, require("../clusterCapacity").STALE_MS),
          s = old ? null : r.summary?.slo?.api;
        return {
          ref: digest("capacity", r._id),
          at: iso(r.measuredAt),
          stale: old,
          samples: number(s?.samples),
          errors: number(s?.errors),
          p95Ms: number(s?.p95Ms),
          sharePct: null
        };
      });
      const total = items.reduce((sum, r) => sum + (r.samples ?? 0), 0);
      for (const r of items) if (total && r.samples !== null) r.sharePct = (100 * r.samples) / total;
      return { items, limited: rows.length > 64 };
    }
  );
  add(
    "vps_capacity_forecast",
    metrics,
    "Next-day RSS in MB for a vps_metrics reporter. Requires a fresh day of history and a stable trend.",
    z.strictObject({ reporterRef: ref }),
    trendSchema,
    async (u, a, now) => {
      const match = (await reporters()).slice(0, 64).filter(r => digest("capacity", r._id) === a.reporterRef);
      if (match.length !== 1) return null;
      const rows = await require("../../models/ClusterCapacitySample")
        .find({ instanceId: match[0]._id, bucket: { $gte: new Date(now - 7 * 86400000) } })
        .select("measuredAt summary.capacity.process.rssMb")
        .sort({ bucket: -1 })
        .limit(2016)
        .maxTimeMS(1500)
        .lean();
      return trend(
        rows.map(r => [r.measuredAt, r.summary?.capacity?.process?.rssMb]),
        now,
        86400000,
        900000
      );
    }
  );
  // Native Docker observation requires a local Admin. Never map truncated peer IDs to local containers.
  const docker = ["docker.read", "loadbalancer.read"];
  const inventory = async () => require("../dockerInventory").snapshot();
  const localRef = id => digest("local-container", id);
  add(
    "docker_resource_usage",
    docker,
    "Local containers only. Per-container CPU and memory from the last hour of host samples are available via docker_diagnostics.",
    empty,
    z.strictObject({ available: flag, at: time, limited: flag, items: z.array(z.strictObject({ ref })).max(20) }),
    async (u, a, now) => {
      const data = await inventory(),
        available = data.status === "online" && !stale(data.collectedAt, Math.max(now, Date.now()), 90000);
      return {
        available,
        at: iso(data.collectedAt),
        limited: !!data.hasMore || data.containers.length > 20,
        items: available ? data.containers.slice(0, 20).map(c => ({ ref: localRef(c.containerId) })) : []
      };
    }
  );
  add(
    "docker_diagnostics",
    docker,
    "Last local CPU %, memory bytes and error groups over the last hour by docker_resource_usage reference. No log text.",
    z.strictObject({ containerRef: ref }),
    z.strictObject({
      at: time,
      stale: flag,
      cpuPct: num,
      memoryBytes: num,
      eventGap: flag,
      failedExits: num,
      oom: num,
      restarts: num,
      unhealthy: num
    }),
    async (user, a, now) => {
      const data = await inventory();
      if (data.status !== "online" || stale(data.collectedAt, Math.max(now, Date.now()), 90000)) return null;
      const found = data.containers.slice(0, 20).filter(c => localRef(c.containerId) === a.containerRef);
      if (found.length !== 1) return null;
      const r = await require("../dockerObserve").history({ user }, found[0].containerId, "1h");
      const last = r.samples.at(-1),
        at = iso(last?.at * 1000),
        old = r.stale || stale(at, Math.max(now, Date.now()), 120000),
        eventGap =
          r.eventsStale || r.eventGap || r.eventsLimited || stale(r.now * 1000, Math.max(now, Date.now()), 120000);
      const count = action =>
        eventGap ? null : r.events.filter(e => e.action === action && (action !== "die" || e.exitCode > 0)).length;
      return {
        at,
        stale: old,
        cpuPct: old ? null : number(last.avg[0]),
        memoryBytes: old ? null : number(last.avg[1]),
        eventGap,
        failedExits: count("die"),
        oom: count("oom"),
        restarts: count("restart"),
        unhealthy: count("health_status: unhealthy")
      };
    }
  );
  for (const name of ["docker_resource_usage", "docker_diagnostics"]) tools[name].adminOnly = true;
}
module.exports = { install, maintenance };
