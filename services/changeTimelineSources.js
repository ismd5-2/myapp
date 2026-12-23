"use strict";
const mongoose = require("mongoose");
const SystemLog = require("../models/SystemLog");
const Incident = require("../models/Incident");
const Audit = require("../models/AuditLog");
const Sample = require("../models/ClusterCapacitySample");
const Journey = require("../models/JourneyState");
const releases = require("./releaseCenter");
const MAX = 40;
const TIMEOUT = 1500;

function rows(model, field, scope, filter, projection) {
  return model
    .find({ ...filter, [field]: { $gt: new Date(scope.from), $lte: new Date(scope.to) } })
    .select(projection)
    .sort({ [field]: -1 })
    .limit(MAX + 1)
    .maxTimeMS(TIMEOUT)
    .lean();
}
function byHost({ host }, fields) {
  return host ? { $or: fields.map(field => ({ [field]: host })) } : {};
}
function byRequest({ requestId }, field = "requestId") {
  return requestId ? { [field]: requestId } : {};
}
function logs(scope) {
  return rows(
    SystemLog,
    "time",
    scope,
    {
      ...byHost(scope, ["nodeId", "nodeLabel"]),
      ...byRequest(scope)
    },
    "time level requestId nodeId nodeLabel releaseSha statusCode"
  );
}
function incidents(scope) {
  return rows(
    Incident,
    "lastSeenAt",
    scope,
    {
      _trash: { $exists: false },
      ...byHost(scope, ["sample.nodeId", "sample.nodeLabel", "host"]),
      ...byRequest(scope, "sample.requestId")
    },
    "lastSeenAt host severity episode status releaseSha sample.requestId sample.nodeId sample.nodeLabel sample.releaseSha sample.statusCode"
  );
}
function config(scope) {
  return rows(
    Audit,
    "createdAt",
    scope,
    { resource: "config", ...byRequest(scope) },
    "createdAt action requestId changes.field changes.before changes.after metadata.keys target"
  );
}
function capacity(scope) {
  return rows(
    Sample,
    "measuredAt",
    scope,
    byHost(scope, ["summary.nodeId", "summary.label"]),
    "instanceId measuredAt summary.nodeId summary.label summary.release.releaseSha summary.capacity.process.cpuPct summary.capacity.process.rssMb"
  );
}
// Stream 8 uses a process instance UUID and a boot UUID. Match only the
// recorded instance, never the newest node or a neighbouring deployment.
async function disk(scope) {
  const points = await mongoose.connection.db
    .collection("admin_operation_history")
    .find(
      {
        stream: 8,
        resolution: "5m",
        expiresAt: { $gt: new Date() },
        at: { $gt: new Date(scope.from), $lte: new Date(scope.to) },
        "values.availableBytes": { $type: "number" }
      },
      { projection: { at: 1, identity: 1, "values.availableBytes": 1 }, maxTimeMS: TIMEOUT }
    )
    .sort({ at: -1 })
    .limit(288)
    .toArray();
  const instances = [...new Set(points.map(item => String(item.identity || "").split(":")[0]).filter(Boolean))];
  if (!instances.length) return [];
  const nodes = await Sample.aggregate([
    { $match: { instanceId: { $in: instances }, measuredAt: { $gt: new Date(scope.from), $lte: new Date(scope.to) } } },
    { $group: { _id: "$instanceId", labels: { $addToSet: "$summary.label" }, ids: { $addToSet: "$summary.nodeId" } } }
  ]).option({ maxTimeMS: TIMEOUT });
  const map = new Map(
    nodes.map(n => [
      n._id,
      { nodeId: n.ids.length === 1 ? n.ids[0] : null, label: n.labels.length === 1 ? n.labels[0] : null }
    ])
  );
  return points
    .map(point => {
      const instance = String(point.identity || "").split(":")[0];
      const node = map.get(instance);
      return { ...point, nodeId: node?.nodeId, label: node?.label };
    })
    .filter(row => !scope.host || row.nodeId === scope.host || row.label === scope.host);
}
async function deployments(scope) {
  return (await releases.timelineHistory())
    .filter(item => item.end > scope.from && item.end <= scope.to)
    .sort((a, b) => b.end - a.end);
}
async function journey(scope) {
  const state = await Journey.findById("read").select("history").maxTimeMS(TIMEOUT).lean();
  return (state?.history || []).filter(item => {
    const at = +new Date(item.finished);
    return at > scope.from && at <= scope.to && (!scope.host || item.nodeId === scope.host);
  });
}
module.exports = { MAX, logs, incidents, config, capacity, disk, deployments, journey };
