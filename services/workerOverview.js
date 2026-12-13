"use strict";
const os = require("node:os");
const Worker = require("../models/WorkerPresence");
const identity = require("./runtimeIdentity");
const permissions = require("./adminPermissions");
const releaseIdentity = require("./releaseIdentity");

const offlineAfterMs = 30000;
const retainMs = 24 * 60 * 60 * 1000;
const states = ["busy", "idle", "draining", "offline", "unavailable"];
let pending = Promise.resolve();

function record(kind, observation, draining = false) {
  if (Worker.db.readyState !== 1) return Promise.resolve();
  const now = new Date();
  const release = releaseIdentity.current();
  const { health, concurrency, activity } = observation;
  const row = {
    kind,
    nodeId: identity.nodeId(),
    host: os.hostname(),
    role: kind === "fleet" ? "fleet" : identity.role(),
    environment: release.environment,
    pid: process.pid,
    version: release.coreVersion,
    releaseSha: release.releaseSha,
    lastSeenAt: now,
    purgeAt: new Date(now.getTime() + retainMs),
    health,
    draining,
    concurrency,
    activity
  };
  // Shutdown and a heartbeat already in flight must publish in order.
  pending = pending
    .then(() => Worker.updateOne({ _id: identity.instanceId }, { $set: row }, { upsert: true, maxTimeMS: 1500 }))
    .catch(() => require("./logger").warn("worker_overview.heartbeat_failed", { kind }));
  return pending;
}

// Only the process which drained its own queue can confirm a clean exit.
// Preserve the last heartbeat and TTL. A crash still uses the 30 s timeout.
function finish() {
  if (Worker.db.readyState !== 1) return Promise.resolve();
  pending = pending
    .then(() =>
      Worker.updateOne(
        { _id: identity.instanceId },
        { $set: { health: "exited", draining: false, activity: [] } },
        { timeoutMS: 1000 }
      )
    )
    .catch(() => require("./logger").warn("worker_overview.exit_failed"));
  return pending;
}

function details(kind) {
  return [
    { $match: { kind } },
    { $sort: { priority: -1, lastSeenAt: -1, _id: 1 } },
    { $limit: 100 },
    { $unset: "priority" }
  ];
}

async function collect() {
  const now = Date.now();
  const [data] = await Worker.aggregate([
    { $match: { environment: releaseIdentity.current().environment, lastSeenAt: { $gte: new Date(now - retainMs) } } },
    {
      $set: {
        state: {
          $switch: {
            branches: [
              { case: { $eq: ["$health", "exited"] }, then: "offline" },
              { case: { $lt: ["$lastSeenAt", new Date(now - offlineAfterMs)] }, then: "offline" },
              { case: { $gt: ["$lastSeenAt", new Date(now + 5000)] }, then: "unavailable" },
              { case: "$draining", then: "draining" },
              { case: { $gt: [{ $size: { $ifNull: ["$activity", []] } }, 0] }, then: "busy" },
              { case: { $eq: ["$health", "up"] }, then: "idle" }
            ],
            default: "unavailable"
          }
        }
      }
    },
    {
      $set: {
        priority: { $indexOfArray: [["offline", "idle", "unavailable", "draining", "busy"], "$state"] }
      }
    },
    {
      $facet: {
        counts: [{ $group: { _id: { kind: "$kind", state: "$state" }, count: { $sum: 1 } } }],
        core: details("core"),
        fleet: details("fleet")
      }
    }
  ]).option({ maxTimeMS: 1500 });
  return data;
}

function view(data, actor) {
  if (!data || !permissions.can(actor, "jobs.read")) return null;
  const fleet = permissions.can(actor, "loadbalancer.read");
  const currentSha = releaseIdentity.current().releaseSha;
  const counts = Object.fromEntries(states.map(state => [state, 0]));
  for (const row of data.counts) {
    if (row._id.kind === "core" || fleet) counts[row._id.state] += row.count;
  }
  const items = [...data.core, ...(fleet ? data.fleet : [])].map(
    ({ _id, kind, host, nodeId, role, pid, version, releaseSha, lastSeenAt, state, concurrency, activity }) => ({
      id: _id,
      kind,
      host,
      nodeId,
      role,
      pid,
      version,
      releaseSha,
      differentRelease: Boolean(currentSha && releaseSha && releaseSha !== currentSha),
      lastSeenAt,
      state,
      concurrency,
      activity: state === "busy" || state === "draining" ? activity || [] : []
    })
  );
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return { items, counts, total };
}

module.exports = { record, finish, collect, view };
