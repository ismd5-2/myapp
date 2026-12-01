"use strict";

const SystemLog = require("../models/SystemLog");
const AppError = require("./appError");
const validation = require("./validation");
const table = require("./tablePresentation");

const SHA = /^[a-f0-9]{40}$/;
const GROUP = /^[a-f0-9]{64}$/;
const DAY = 86400000;
const invalid = () => new AppError(400, "errors.validation");

function origin() {
  const runtime = require("./runtimeIdentity");
  const release = require("./releaseIdentity").current();
  return {
    nodeId: runtime.nodeId(),
    nodeLabel: String(process.env.CLUSTER_NODE_LABEL || require("node:os").hostname())
      .trim()
      .slice(0, 120),
    serviceRole: runtime.role(),
    releaseSha: release.releaseSha
  };
}

function filterFor(query = {}) {
  const filter = {};
  if (query.recordId !== undefined) filter._id = new SystemLog.base.Types.ObjectId(validation.objectId(query.recordId));
  const pattern = table.pattern(query.q);
  if (pattern) filter.$or = ["message", "path", "requestId", "details.traceId"].map(field => ({ [field]: pattern }));
  for (const [key, field, expression, unknown] of [
    ["requestId", "requestId", /^[A-Za-z0-9._:-]{1,160}$/],
    ["traceId", "details.traceId", /^[a-f0-9]{32}$/i],
    ["nodeId", "nodeId", /^[^\p{Cc}]{1,160}$/u, true],
    ["serviceRole", "serviceRole", /^(combined|web|worker)$/, true],
    ["releaseSha", "releaseSha", SHA, true],
    ["causeKey", "causeKey", GROUP]
  ]) {
    const value = query[key];
    if (value === undefined) continue;
    if (unknown && value === "unknown") {
      filter[field] = { $in: [null, ""] };
      continue;
    }
    if (typeof value !== "string" || !expression.test(value)) throw invalid();
    filter[field] = key === "traceId" ? validation.traceId(value) : value;
  }
  if (query.level !== undefined) {
    if (!["warn", "error"].includes(query.level)) throw invalid();
    filter.level = query.level;
  }
  if (query.status !== undefined) {
    const bands = { "2xx": 200, "3xx": 300, "4xx": 400, "5xx": 500 };
    if (query.status === "none") filter.statusCode = null;
    else {
      if (typeof query.status !== "string" || !Object.hasOwn(bands, query.status)) throw invalid();
      const start = bands[query.status];
      filter.statusCode = { $gte: start, $lt: start + 100 };
    }
  }
  for (const [key, operator] of [
    ["from", "$gte"],
    ["to", "$lte"]
  ]) {
    const time = query[key];
    if (time === undefined) continue;
    if (
      typeof time !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) ||
      !Number.isFinite(Date.parse(time)) ||
      new Date(time).toISOString() !== time
    )
      throw invalid();
    (filter.time ||= {})[operator] = new Date(time);
  }
  if (filter.time?.$gte > filter.time?.$lte) throw invalid();
  return filter;
}

function rollup(match, groupBy = "$causeKey") {
  return [
    { $match: match },
    { $sort: { time: -1, _id: -1 } },
    {
      $group: {
        _id: groupBy,
        sample: { $first: "$message" },
        count: { $sum: 1 },
        first: { $min: "$time" },
        last: { $max: "$time" },
        errors: { $sum: { $cond: [{ $eq: ["$level", "error"] }, 1, 0] } },
        nodes: { $addToSet: "$nodeId" },
        incidentKeys: { $addToSet: "$incidentGroupKey" }
      }
    }
  ];
}
const known = { $type: "string", $ne: "" };
const aggregate = pipeline => SystemLog.aggregate(pipeline).option({ maxTimeMS: 6000, allowDiskUse: true });

function summary(row) {
  const keys = (row.incidentKeys || []).filter(Boolean);
  return {
    group: row._id,
    message: require("./logger").clean(row.sample),
    count: row.count,
    first: row.first,
    last: row.last,
    errors: row.errors,
    nodeCount: (row.nodes || []).filter(Boolean).length,
    nodes: (row.nodes || []).filter(Boolean).sort().slice(0, 20),
    incidentGroupKey: keys.length === 1 ? keys[0] : null
  };
}

async function groups(query) {
  const filter = filterFor(query);
  const limit = validation.integer(query.limit, { min: 1, max: 100, fallback: 50 });
  const offset = table.offset(query, limit);
  if (offset === null) throw invalid();
  delete filter.causeKey;
  const [[result], ungrouped] = await Promise.all([
    aggregate([
      ...rollup({ ...filter, causeKey: known }),
      {
        $facet: {
          items: [{ $sort: { last: -1, _id: 1 } }, { $skip: offset }, { $limit: limit }],
          counts: [{ $count: "total" }]
        }
      }
    ]),
    SystemLog.countDocuments({ ...filter, causeKey: { $in: ["", null] } }).maxTimeMS(6000)
  ]);
  return { items: (result?.items || []).map(summary), total: result?.counts[0]?.total || 0, ungrouped };
}

function comparisonFilter(input = {}) {
  const allowed = ["releaseSha", "from", "to", "nodeId", "serviceRole", "level", "status"];
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !allowed.includes(key))
  )
    throw invalid();
  const filter = filterFor(input);
  if (!filter.time?.$gte || !filter.time?.$lte || +filter.time.$lte - +filter.time.$gte > 31 * DAY) throw invalid();
  return filter;
}

async function compare(body) {
  const before = comparisonFilter(body?.before);
  const after = comparisonFilter(body?.after);
  const lookback = require("./retention").days("systemLogs");
  const cutoff = new Date(Date.now() - lookback * DAY);
  const indexWindow = async filter => {
    const [{ grouped = [], totals = [], releases = [] } = {}] = await aggregate([
      { $match: filter },
      {
        $facet: {
          grouped: [...rollup({ causeKey: known }), { $sort: { count: -1, _id: 1 } }, { $limit: 501 }],
          totals: [
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                ungrouped: {
                  $sum: { $cond: [{ $ifNull: ["$causeKey", false] }, { $cond: [{ $eq: ["$causeKey", ""] }, 1, 0] }, 1] }
                }
              }
            }
          ],
          releases: [{ $group: { _id: { $ifNull: ["$releaseSha", ""] }, count: { $sum: 1 } } }]
        }
      }
    ]);
    return {
      rows: grouped,
      info: {
        from: filter.time.$gte,
        to: filter.time.$lte,
        count: totals[0]?.count || 0,
        ungrouped: totals[0]?.ungrouped || 0,
        unversioned: releases.find(row => !row._id)?.count || 0,
        releaseCount: releases.filter(row => row._id).length,
        pastRetention: filter.time.$gte < cutoff
      }
    };
  };
  const [left, right] = await Promise.all([indexWindow(before), indexWindow(after)]);
  const truncated = left.rows.length > 500 || right.rows.length > 500;
  const leftMap = new Map(left.rows.slice(0, 500).map(row => [row._id, summary(row)]));
  const rightMap = new Map(right.rows.slice(0, 500).map(row => [row._id, summary(row)]));
  const items = [...new Set([...leftMap.keys(), ...rightMap.keys()])].map(group => {
    const old = leftMap.get(group) || null;
    const current = rightMap.get(group) || null;
    // An absent group in a truncated ranking has an unknown count.
    const beforeCount = old?.count ?? (left.rows.length > 500 ? null : 0);
    const afterCount = current?.count ?? (right.rows.length > 500 ? null : 0);
    return {
      group,
      message: (current || old).message,
      before: old,
      after: current,
      beforeCount,
      afterCount,
      delta: beforeCount === null || afterCount === null ? null : afterCount - beforeCount
    };
  });
  items.sort((a, b) => Math.abs(b.delta ?? -1) - Math.abs(a.delta ?? -1) || a.group.localeCompare(b.group));
  return { before: left.info, after: right.info, items, truncated };
}

module.exports = { origin, filterFor, groups, compare };
