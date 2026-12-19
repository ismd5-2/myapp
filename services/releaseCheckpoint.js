"use strict";
// The shared backup lease blocks new writes. Every serving instance must
// acknowledge that the local requests which preceded this lease have exited.
const Lock = require("../models/OperationLock");
const Node = require("../models/ManagementNode");
const runtime = require("./runtimeIdentity");
const identity = require("./releaseIdentity");
const gate = require("./operationLock");

function membership(nodes, peers, sha, primary) {
  const expected = new Set([...peers, primary]);
  if (expected.size !== peers.length + 1 || nodes.length !== expected.size || !/^[a-f0-9]{40}$/.test(sha))
    throw Error("release_membership_changed");
  for (const row of nodes)
    if (!expected.delete(row.nodeId) || row.draining || row.sourceSha !== sha || row.environment !== "production")
      throw Error("release_membership_changed");
  return nodes.map(row => row._id).sort();
}
function shared() {
  return (
    ["STORAGE_SHARED_LOCAL", "CUSTOM_ASSETS_SHARED", "ADDON_SHARED_STORAGE"].every(k => process.env[k] === "true") &&
    process.env.REALTIME_DRIVER === "redis"
  );
}
let pauseUntil = 0;
function peerPaused() {
  return !!process.env.VPS_NODE_ID && pauseUntil > Date.now();
}
async function acknowledge() {
  if (!shared() || (!process.env.VPS_NODE_ID && process.env.VPS_FLEET_PRIMARY !== "true")) return;
  if (process.env.VPS_NODE_ID) {
    const marker = await gate.active("release-primary");
    pauseUntil = marker ? new Date(marker.expiresAt).getTime() : 0;
  }
  const lease = await gate.active();
  if (lease?.kind !== "backup") return;
  if (process.env.VPS_NODE_ID && !peerPaused()) return;
  const id = "release-drain:" + runtime.instanceId;
  await require("./writeGate").drain();
  await require("./cron").drain();
  await require("./emailOutbox").drain();
  if ((await gate.active())?.owner !== lease.owner || require("./nodeLifecycle").isDraining()) return;
  await Lock.updateOne(
    { _id: id },
    {
      $set: {
        owner: lease.owner,
        kind: "release-drain",
        workerId: runtime.instanceId,
        expiresAt: new Date(Date.now() + 20000)
      }
    },
    { upsert: true }
  );
}
async function fence(peers, assert) {
  if (
    !Array.isArray(peers) ||
    !peers.length ||
    !peers.every(p => /^[a-f0-9]{24}$/.test(p)) ||
    !shared() ||
    process.env.VPS_NODE_ID ||
    process.env.VPS_FLEET_PRIMARY !== "true" ||
    Number(process.env.CLUSTER_EXPECTED_NODES) !== peers.length + 1
  )
    throw Error("release_fleet_unverified");
  const sha = identity.current().releaseSha;
  const lease = await gate.active();
  if (lease?.kind !== "backup" || !lease.owner) throw Error("release_lease_missing");
  const live = async () =>
    membership(
      await Node.find({ lastSeenAt: { $gte: new Date(Date.now() - 20000) } })
        .limit(102)
        .lean(),
      peers,
      sha,
      runtime.nodeId()
    );
  const initial = await live();
  // Application peers keep serving reads. Only primary can claim shared work
  // until the transaction has settled. Expiration also covers a lost controller.
  await Lock.updateOne(
    { _id: "release-primary" },
    { $set: { kind: "release-primary", owner: lease.owner, expiresAt: new Date(Date.now() + 4 * 3600000) } },
    { upsert: true }
  );
  const verified = async () => {
    assert();
    if ((await gate.active())?.owner !== lease.owner || initial.join() !== (await live()).join())
      throw Error("release_fleet_changed");
    const rows = await Lock.find({ kind: "release-drain", owner: lease.owner, expiresAt: { $gt: new Date() } }).lean();
    assert();
    return (
      rows
        .map(row => row.workerId)
        .sort()
        .join() === initial.join()
    );
  };
  const limit = Date.now() + 45000;
  while (!(await verified())) {
    if (Date.now() > limit) throw Error("release_drain_timeout");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  return async () => {
    if (!(await verified())) throw Error("release_drain_lost");
  };
}
module.exports = { membership, acknowledge, fence, peerPaused };
