const crypto = require("crypto");
const Incident = require("../models/Incident");
const AppError = require("./appError");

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

async function capture(payload = {}) {
  const fp = fingerprint(payload);
  const safe = require("./logger").clean(payload);
  const now = new Date();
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
        host: String(payload.host || require("node:os").hostname()).slice(0, 100),
        releaseSha: /^[a-f0-9]{40}$/.test(process.env.RELEASE_SHA || "") ? process.env.RELEASE_SHA : ""
      },
      $inc: { count: 1 }
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ];
  let item;
  try {
    item = await Incident.findOneAndUpdate(...update);
  } catch (error) {
    if (error.code !== 11000) throw error;
    item = await Incident.findOneAndUpdate(update[0], update[1], { new: true });
    if (!item) throw error;
  }
  if (item.status === "resolved") {
    item =
      (await Incident.findOneAndUpdate(
        { _id: item._id, status: "resolved" },
        {
          $set: { status: "open", resolvedAt: null, resolvedBy: null, episode: (item.episode || 1) + 1 }
        },
        { new: true }
      )) || (await Incident.findById(item._id));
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

async function list({
  page = 1,
  limit = 10,
  status = "",
  severity: level = "",
  q = "",
  module: component = "",
  host = "",
  code = "",
  from = "",
  to = "",
  release = ""
} = {}) {
  const filter = {};
  if (status) filter.status = status === "active" ? { $in: activeStatuses } : status;
  if (level) filter.severity = level;
  if (component) filter.module = String(component).slice(0, 100);
  if (host) filter.host = String(host).slice(0, 100);
  if (code) filter.code = String(code).slice(0, 100);
  if (release) filter.releaseSha = String(release).slice(0, 40);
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
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
  const [items, total, open, critical] = await Promise.all([
    Incident.find(filter)
      .sort({ lastSeenAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Incident.countDocuments(filter),
    Incident.countDocuments({ status: { $in: activeStatuses } }),
    Incident.countDocuments({
      status: { $in: activeStatuses },
      severity: "critical"
    })
  ]);
  return {
    items: items.map(({ sample, ...item }) => item),
    total,
    page: safePage,
    limit: safeLimit,
    summary: { open, critical }
  };
}

async function setStatus(id, status, actor = null) {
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
  const item = await Incident.findByIdAndUpdate(id, { $set: patch }, { new: true });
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
module.exports = { capture, list, setStatus, fingerprint, event, publish };
