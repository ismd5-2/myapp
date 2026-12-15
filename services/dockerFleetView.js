"use strict";
const grants = require("./permissionEngine");
const admin = require("./adminPermissions");
const AppError = require("./appError");
const Node = require("../models/VpsNode");
const Cluster = require("../models/VpsCluster");
const STATES = new Set(["created", "restarting", "running", "removing", "paused", "exited", "dead"]);
function parsePeer(info, node, now = Date.now()) {
  if (!node.machineId || node.machineId !== info?.machineId || String(node._id) !== info?.nodeId) return null;
  const source = info.dockerView;
  if (
    source?.state !== "available" ||
    !Array.isArray(source.data?.items) ||
    source.data.items.length > 100 ||
    typeof source.data.limited !== "boolean"
  )
    return null;
  const seen = new Set(),
    items = [];
  for (const row of source.data.items) {
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      row.some(v => typeof v !== "string") ||
      !/^[a-f0-9]{64}$/.test(row[0]) ||
      seen.has(row[0]) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/.test(row[1]) ||
      !STATES.has(row[2])
    )
      return null;
    seen.add(row[0]);
    items.push({ id: row[0], name: row[1], state: row[2] });
  }
  return {
    machineId: node.machineId,
    revision: node.revision,
    collectedAt: new Date(now),
    limited: source.data.limited,
    items
  };
}
const age = (date, now) => (date ? now - new Date(date).getTime() : NaN);
function view(node, now) {
  const d = node.dockerView,
    route = node.observed?.routing;
  const valid = Boolean(
    d && d.machineId && d.machineId === node.machineId && d.revision === node.revision && Array.isArray(d.items)
  );
  const elapsed = age(d?.collectedAt, now),
    lastRoute = age(route?.checkedAt, now);
  return {
    label: node.label,
    environment: node.environment,
    role: node.role,
    state: node.state,
    maintenance: node.maintenance === true,
    ready: lastRoute >= 0 && lastRoute < 90000 && typeof route?.ready === "boolean" ? route.ready : null,
    collectedAt: valid && elapsed >= 0 ? d.collectedAt : null,
    stale: !valid || !(elapsed >= 0 && elapsed < 300000),
    limited: valid && d.limited === true,
    items:
      valid && elapsed >= 0
        ? d.items.slice(0, 100).map(({ id, name, state }) => ({ id: id.slice(0, 12), name, state }))
        : []
  };
}
async function list(req) {
  if (!grants.can(req.user, "docker.read") || !admin.can(req.user, "loadbalancer.read"))
    throw new AppError(403, "errors.forbidden");
  const [nodes, cluster] = await Promise.all([
    Node.find({ activeRegistration: true })
      .sort({ _id: 1 })
      .select("label environment role state maintenance observed.routing revision machineId dockerView")
      .limit(65)
      .maxTimeMS(2500)
      .lean(),
    Cluster.findById("fleet").select("lastWorkerAt").maxTimeMS(2500).lean()
  ]);
  const now = Date.now(),
    elapsed = age(cluster?.lastWorkerAt, now);
  return {
    worker: elapsed >= 0 && elapsed < 45000,
    lastWorkerAt: cluster?.lastWorkerAt || null,
    limited: nodes.length > 64,
    nodes: nodes.slice(0, 64).map(n => view(n, now))
  };
}
module.exports = { list, view, parsePeer };
