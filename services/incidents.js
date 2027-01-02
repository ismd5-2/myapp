const crypto = require("crypto");
const Incident = require("../models/Incident");
const User = require("../models/User");
const AppError = require("./appError");

const { incidentSummary, sampleProjection } = require("./incidentSummary");

function fingerprint(payload = {}) {
  const error = payload.error || {};
  return crypto
    .createHash("sha256")
    .update(
      [
        payload.host || require("node:os").hostname(),
        payload.message || "",
        payload.path || "",
        payload.method || "",
        payload.statusCode || "",
        error.name || "",
        error.code || "",
        error.message || ""
      ].join("|")
    )
    .digest("hex");
}

function severity(payload) {
  if (payload.alert === true || Number(payload.statusCode) >= 500) return "critical";
  return payload.level === "warn" ? "warning" : "error";
}

function publish(payload = {}) {
  require("./realtimeCluster")
    .publish("emit-permission", { grant: "incidents.read", event: "core:incidents", data: payload })
    .catch(() => {});
  try {
    require("./realtime").emitLocalPermission?.("incidents.read", "core:incidents", payload);
  } catch {}
}

async function capture(payload = {}, options = {}) {
  const fp = fingerprint(payload);
  const safe = require("./logger").clean(payload);
  const now = new Date();
  const host = String(payload.host || require("node:os").hostname()).slice(0, 100);
  const normalizedGroup = require("./incidentWorkspace").groupKey(safe, host);
  const update = [
    { fingerprint: fp },
    {
      $setOnInsert: {
        fingerprint: fp,
        title: String(payload.message || payload.error?.message || "System incident").slice(0, 300),
        firstSeenAt: now,
        status: "open"
      },
      $set: {
        lastSeenAt: now,
        severity: severity(payload),
        sample: safe,
        module: String(
          payload.module || (["cache", "config", "permissions"].includes(payload.path) ? payload.path : "")
        ).slice(0, 100),
        code: String(payload.error?.code || "").slice(0, 100),
        host,
        normalizedGroup,
        releaseSha: /^[a-f0-9]{40}$/.test(process.env.RELEASE_SHA || "") ? process.env.RELEASE_SHA : ""
      },
      $unset: { _trash: "" },
      $inc: { count: 1 }
    },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
  ];
  // An observer works on an earlier snapshot. Do not override an operator's
  // acknowledgement, deletion or resolution while it was collecting evidence.
  const observed = options?.observed;
  if (observed !== undefined) {
    delete update[1].$unset;
    if (observed === null) {
      // Only insert. A competing writer wins the unique fingerprint.
      update[0]._id = new Incident.base.Types.ObjectId();
    } else {
      if (!["resolved", "open"].includes(observed.status) || !observed.lastSeenAt || observed.fingerprint !== fp)
        return null;
      Object.assign(update[0], {
        _id: observed._id,
        status: observed.status,
        lastSeenAt: observed.lastSeenAt,
        _trash: { $exists: false }
      });
      update[2].upsert = false;
      delete update[1].$setOnInsert;
      if (observed.status === "resolved") {
        update[0].resolvedAt = observed.resolvedAt ?? null;
        Object.assign(update[1].$set, {
          status: "open",
          resolvedAt: null,
          resolvedBy: null,
          reopenedAt: now,
          episode: (observed.episode || 1) + 1
        });
      }
    }
  }
  let item;
  try {
    item = await Incident.findOneAndUpdate(...update);
    if (!item && observed !== undefined) return null;
  } catch (error) {
    if (error.code !== 11000) throw error;
    if (observed !== undefined) return null;
    item = await Incident.findOneAndUpdate(update[0], update[1], { returnDocument: "after" });
    if (!item) throw error;
  }
  if (observed?.status === "resolved") {
    await event(item, "recurrence", null, { releaseSha: item.releaseSha, previouslyResolvedAt: observed.resolvedAt });
  } else if (item.status === "resolved") {
    const previousResolution = item.resolvedAt;
    const reopened = await Incident.findOneAndUpdate(
      { _id: item._id, status: "resolved" },
      {
        $set: { status: "open", resolvedAt: null, resolvedBy: null, episode: (item.episode || 1) + 1, reopenedAt: now },
        $unset: { _trash: "" }
      },
      { returnDocument: "after" }
    );
    item = reopened || (await Incident.findById(item._id));
    if (reopened) {
      require("./realtime").emitLocalPermission("incidents.read", "core:trash", {});
      await event(item, "recurrence", null, { releaseSha: item.releaseSha, previouslyResolvedAt: previousResolution });
    }
  }
  await event(
    item,
    "occurrence",
    null,
    { sample: safe, host: item.host, module: item.module, releaseSha: item.releaseSha },
    String(Math.floor(now.getTime() / 60000))
  );
  publish({ id: String(item._id), status: item.status, severity: item.severity, count: item.count });
  return item.toObject();
}

const activeStatuses = ["open", "investigating", "mitigating", "monitoring"];
const viewerId = viewer => new Incident.base.Types.ObjectId(String(viewer));

function filterFor(
  {
    status = "",
    severity: level = "",
    q = "",
    module: component = "",
    host = "",
    code = "",
    from = "",
    to = "",
    release = "",
    group = "",
    assignment = ""
  } = {},
  viewer,
  now = new Date()
) {
  const filter = { _trash: { $exists: false } };
  if (status) filter.status = status === "active" ? { $in: activeStatuses } : status;
  if (assignment) {
    if (assignment === "mine" && viewer) filter.assignee = viewerId(viewer);
    else if (assignment === "unassigned") filter.assignee = null;
    else if (assignment === "overdue") {
      filter.dueAt = { $lte: now, $type: "date" };
      filter.$and = [{ status: { $in: activeStatuses } }];
    } else throw new AppError(400, "errors.validation");
  }
  if (level) filter.severity = level;
  if (component) filter.module = String(component).slice(0, 100);
  if (host) filter.host = String(host).slice(0, 100);
  if (code) filter.code = String(code).slice(0, 100);
  if (release) filter.releaseSha = String(release).slice(0, 40);
  if (group) {
    if (typeof group !== "string" || !/^[a-f0-9]{64}$/.test(group)) throw new AppError(400, "errors.validation");
    filter.normalizedGroup = group;
  }
  if (q) {
    const pattern = String(q)
      .slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = ["title", "code", "module", "host"].map(key => ({ [key]: { $regex: pattern, $options: "i" } }));
  }
  if (from || to) {
    filter.lastSeenAt = {};
    for (const [key, value] of [
      ["$gte", from],
      ["$lte", to]
    ])
      if (value) {
        const date = new Date(key === "$lte" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T23:59:59.999Z" : value);
        if (!Number.isFinite(date.getTime())) throw new AppError(400, "errors.validation");
        filter.lastSeenAt[key] = date;
      }
  }
  return filter;
}

async function groupedPage(filter, offset, size, order) {
  const groups = await require("../models/IncidentGroup").distinct("_id");
  const [result] = await Incident.aggregate([
    { $match: filter },
    { $set: { sample: sampleProjection } },
    { $sort: { lastSeenAt: -1, _id: -1 } },
    {
      $group: {
        _id: { $cond: [{ $in: ["$normalizedGroup", groups] }, "$normalizedGroup", "$_id"] },
        row: { $first: "$$ROOT" },
        first: { $min: "$firstSeenAt" },
        count: { $sum: "$count" },
        records: { $sum: 1 },
        recurrences: { $sum: { $max: [0, { $subtract: [{ $ifNull: ["$episode", 1] }, 1] }] } },
        active: { $max: { $in: ["$status", activeStatuses] } },
        severity: {
          $max: { $cond: [{ $eq: ["$severity", "critical"] }, 3, { $cond: [{ $eq: ["$severity", "error"] }, 2, 1] }] }
        }
      }
    },
    {
      $sort: {
        ...(order === "recurrence" ? { recurrences: -1 } : order === "oldest" ? { first: 1 } : {}),
        "row.lastSeenAt": -1,
        "row._id": -1
      }
    },
    { $facet: { items: [{ $skip: offset }, { $limit: size }], total: [{ $count: "value" }] } }
  ]);
  const items = result?.items || [];
  const policies = new Map(
    (
      await require("../models/IncidentGroup")
        .find({
          _id: { $in: items.map(group => group._id).filter(key => typeof key === "string") }
        })
        .select("mutedUntil muteReason muteRevision")
        .lean()
    ).map(group => [group._id, group])
  );
  return {
    items: items.map(group => ({
      mute: policies.get(group._id)
        ? {
            until: policies.get(group._id).mutedUntil,
            reason: policies.get(group._id).muteReason,
            revision: policies.get(group._id).muteRevision ?? 0
          }
        : null,
      ...group.row,
      firstSeenAt: group.first,
      count: group.count,
      severity: ["", "warning", "error", "critical"][group.severity],
      status: group.active && !activeStatuses.includes(group.row.status) ? "open" : group.row.status,
      groupKey: typeof group._id === "string" ? group._id : null,
      groupRecords: group.records,
      recurrences: group.recurrences
    })),
    total: result?.total?.[0]?.value || 0
  };
}

// These counters refer to active records across all pages, independent of grouping and filters.
async function activeSummary(viewer, now) {
  const countIf = condition => ({ $sum: { $cond: [condition, 1, 0] } });
  const [summary] = await Incident.aggregate([
    { $match: filterFor({ status: "active" }) },
    {
      $group: {
        _id: null,
        open: { $sum: 1 },
        critical: countIf({ $eq: ["$severity", "critical"] }),
        unassigned: countIf({ $eq: [{ $ifNull: ["$assignee", null] }, null] }),
        overdue: countIf({ $and: [{ $eq: [{ $type: "$dueAt" }, "date"] }, { $lte: ["$dueAt", now] }] }),
        mine: viewer ? countIf({ $eq: ["$assignee", viewerId(viewer)] }) : { $sum: 0 }
      }
    },
    { $project: { _id: 0 } }
  ]);
  return summary || { open: 0, critical: 0, unassigned: 0, overdue: 0, mine: 0 };
}

async function listItems(items, t) {
  // A group's representative record does not own the other members' assignments.
  const owner = item => {
    if (item.groupRecords > 1 || !Incident.base.isObjectIdOrHexString(item.assignee)) return null;
    return String(item.assignee);
  };
  const ids = [...new Set(items.map(owner).filter(Boolean))];
  const people = ids.length
    ? await User.find({ _id: { $in: ids } })
        .select("name")
        .lean()
    : [];
  const names = new Map(people.map(user => [String(user._id), user.name]));
  return items.map(({ sample, ...item }) => ({
    ...item,
    assigneeName: names.get(owner(item)) || null,
    summaryText: incidentSummary(item.title, sample, t)
  }));
}

async function list({ page = 1, limit = 10, view = "", order = "", ...filters } = {}, viewer, t) {
  const now = new Date();
  const filter = filterFor(filters, viewer, now);
  if (!["", "recurrence", "oldest"].includes(order)) throw new AppError(400, "errors.validation");
  const sort = {
    ...(order === "recurrence" ? { episode: -1 } : order === "oldest" ? { firstSeenAt: 1 } : {}),
    lastSeenAt: -1,
    _id: -1
  };
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
  const offset = (safePage - 1) * safeLimit;
  const rows =
    view === "groups" && !filters.group
      ? groupedPage(filter, offset, safeLimit, order)
      : Promise.all([
          Incident.find(filter).sort(sort).skip(offset).limit(safeLimit).lean(),
          Incident.countDocuments(filter)
        ]).then(([items, total]) => ({ items, total }));
  const [{ items, total }, summary, recordTotal] = await Promise.all([
    rows,
    activeSummary(viewer, now),
    view === "groups" && !filters.group ? Incident.countDocuments(filter) : Promise.resolve(null)
  ]);
  return {
    items: await listItems(items, t),
    total,
    ...(recordTotal === null ? {} : { recordTotal }),
    page: safePage,
    limit: safeLimit,
    summary
  };
}

async function setStatus(id, status, actor = null, { expectedStatus, lastSeenAt } = {}) {
  if (!["open", "investigating", "mitigating", "monitoring", "resolved", "ignored"].includes(status))
    throw new AppError(400, "errors.validation");
  const patch = { status };
  if (status === "resolved") {
    patch.resolvedAt = new Date();
    patch.resolvedBy = actor || null;
  } else {
    patch.resolvedAt = null;
    patch.resolvedBy = null;
  }
  const filter = { _id: id, _trash: { $exists: false } };
  if (expectedStatus) filter.status = expectedStatus;
  if (lastSeenAt) filter.lastSeenAt = lastSeenAt;
  const item = await Incident.findOneAndUpdate(filter, { $set: patch }, { returnDocument: "after" });
  if (!item && expectedStatus) return null;
  if (!item) throw new AppError(404, "errors.not_found");
  await event(item, "status", actor, { status });
  publish({ id: String(item._id), status: item.status });
  require("./eventBus")
    .emit("incident.status.updated", { id: String(item._id), status }, { source: "incidents" })
    .catch(() => {});
  return item.toObject();
}

async function event(item, type, actor, data = {}, bucket = require("crypto").randomUUID()) {
  const id = String(item._id || item.id);
  const episode = item.episode || 1;
  const safe = require("./logger").clean(data);
  const bounded = JSON.stringify(safe).length <= 12000 ? safe : { truncated: true };
  try {
    await require("../models/IncidentEvent").updateOne(
      { _id: id + ":" + episode + ":" + type + ":" + bucket },
      {
        $setOnInsert: {
          incident: id,
          episode,
          type,
          actor: actor || null,
          data: bounded,
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 90 * 86400000)
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  publish({ id, type });
}
// Acknowledge exactly one unchanged episode. Never close, reassign or remove quarantine.
async function acknowledge(user, id, preview, receipt) {
  const permissions = require("./adminPermissions");
  if (!permissions.can(user, "incidents.read") || !permissions.can(user, "incidents.write"))
    throw new AppError(403, "errors.forbidden");
  const item = await Incident.findOneAndUpdate(
    {
      ...filterFor({ status: "active" }, user._id),
      _id: id,
      episode: preview.episode,
      $and: [{ status: preview.status }],
      updatedAt: new Date(preview.updatedAt),
      lastSeenAt: new Date(preview.lastSeenAt),
      "acknowledgement.episode": { $ne: preview.episode }
    },
    { $set: { acknowledgement: { episode: preview.episode, at: new Date(), actor: user._id, receipt } } },
    { returnDocument: "after" }
  );
  if (!item) return false;
  await event(item, "acknowledged", user._id, {}, receipt);
  return true;
}
async function discard(req, id) {
  return require("./trash").discard("core.incidents", { _id: new Incident.base.Types.ObjectId(String(id)) }, req);
}
module.exports = { acknowledge, capture, list, filterFor, setStatus, fingerprint, event, publish, discard };
