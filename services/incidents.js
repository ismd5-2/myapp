const crypto = require("crypto");
const Incident = require("../models/Incident");
const AppError = require("./appError");

function fingerprint(payload = {}) {
  const error = payload.error || {};
  return crypto
    .createHash("sha256")
    .update(
      [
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
  try {
    require("./realtime").emitLocalPermission?.("incidents.read", "core:incidents", payload);
  } catch {}
}

async function capture(payload = {}) {
  const fp = fingerprint(payload);
  const safe = require("./logger").clean(payload);
  const now = new Date();
  let item = await Incident.findOneAndUpdate(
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
        sample: safe
      },
      $inc: { count: 1 }
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  if (item.status === "resolved") {
    item.status = "open";
    item.resolvedAt = null;
    item.resolvedBy = null;
    await item.save();
  }
  publish({ id: String(item._id), status: item.status, severity: item.severity, count: item.count });
  return item.toObject();
}

async function list({ page = 1, limit = 10, status = "", severity: level = "" } = {}) {
  const filter = {};
  if (status) filter.status = status;
  if (level) filter.severity = level;
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
  const [items, total, open, critical] = await Promise.all([
    Incident.find(filter)
      .sort({ lastSeenAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    Incident.countDocuments(filter),
    Incident.countDocuments({ status: "open" }),
    Incident.countDocuments({ status: "open", severity: "critical" })
  ]);
  return { items, total, page: safePage, limit: safeLimit, summary: { open, critical } };
}

async function setStatus(id, status, actor = null) {
  if (!["open", "resolved", "ignored"].includes(status)) throw new AppError(400, "errors.validation");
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
  publish({ id: String(item._id), status: item.status });
  require("./eventBus")
    .emit("incident.status.updated", { id: String(item._id), status }, { source: "incidents" })
    .catch(() => {});
  return item.toObject();
}

module.exports = { capture, list, setStatus, fingerprint };
