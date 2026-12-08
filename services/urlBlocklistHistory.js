const Snapshot = require("../models/UrlBlocklistSnapshot");
const Delivery = require("../models/UrlBlocklistDelivery");
const AppError = require("./appError");

const daysToKeep = 90;
const minimumVersions = 100;
const deleteBatchLimit = 25;
const ageBoundary = now => new Date(now - daysToKeep * 86400000);

async function diff(current, revision, initialRules) {
  if (!/^(0|[1-9]\d*)$/.test(String(revision)) || !Number.isSafeInteger(Number(revision)) || revision > current._id)
    throw new AppError(400, "errors.validation");
  const previous =
    +revision === 0 ? { _id: 0, rules: initialRules } : await Snapshot.findById(revision).lean().maxTimeMS(1500);
  if (!previous) throw new AppError(404, "errors.not_found");
  const before = new Map(previous.rules.map(rule => [rule.id, rule]));
  const changes = [];
  for (const rule of current.rules) {
    const old = before.get(rule.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(rule))
      changes.push({ action: old ? "changed" : "added", before: old || null, after: rule });
    before.delete(rule.id);
  }
  for (const old of before.values()) changes.push({ action: "removed", before: old, after: null });
  return { revision: current._id, previous: previous._id, changes };
}

async function retentionPreview(current, now = Date.now()) {
  const enabled = process.env.URL_BLOCKLIST_V2_RETENTION_DELETE === "true";
  const plan = { revision: current._id, daysToKeep, minimumVersions, deleteBatchLimit, enabled };
  const protectedIds = new Set([current._id, current.restoredFrom]);
  for (const intent of current.intents || []) protectedIds.add(intent.revision);
  const deliveries = await Delivery.find().select("desired verified pending").limit(501).lean().maxTimeMS(1500);
  if (current.holds?.length || deliveries.length > 500 || deliveries.some(row => row.pending))
    return { ...plan, state: "blocked", candidates: [] };
  for (const row of deliveries) {
    protectedIds.add(row.desired);
    protectedIds.add(row.verified);
  }
  const boundary = ageBoundary(now);
  const keep = await Snapshot.find()
    .select("_id restoredFrom")
    .sort({ _id: -1 })
    .limit(minimumVersions)
    .lean()
    .maxTimeMS(1500);
  for (const row of keep) {
    protectedIds.add(row._id);
    protectedIds.add(row.restoredFrom);
  }
  const origins = await Snapshot.find({ restoredFrom: { $gt: 0 } })
    .select("restoredFrom")
    .limit(2001)
    .lean()
    .maxTimeMS(1500);
  if (origins.length > 2000) return { ...plan, state: "blocked", candidates: [] };
  for (const row of origins) protectedIds.add(row.restoredFrom);
  const candidates = await Snapshot.find({
    _id: { $lt: current._id, $nin: [...protectedIds].filter(Number.isFinite) },
    createdAt: { $lt: boundary },
    pinnedAt: null
  })
    .select("createdAt")
    .sort({ _id: 1 })
    .limit(100)
    .lean()
    .maxTimeMS(1500);
  return { ...plan, state: "preview", candidates };
}

async function planDeletion(current, revisions, now = Date.now()) {
  if (
    !Array.isArray(revisions) ||
    !revisions.length ||
    revisions.length > deleteBatchLimit ||
    revisions.some(id => !Number.isSafeInteger(id) || id < 1) ||
    new Set(revisions).size !== revisions.length
  )
    throw new AppError(400, "errors.validation");
  const plan = await retentionPreview(current, now);
  if (!plan.enabled) throw new AppError(409, "url_blocklist.retention_disabled");
  const eligible = new Set(plan.candidates.map(item => item._id));
  if (plan.state !== "preview" || !revisions.every(id => eligible.has(id))) throw new AppError(409, "errors.conflict");
  return {
    _id: { $in: revisions },
    pinnedAt: null,
    createdAt: { $lt: ageBoundary(now) }
  };
}

module.exports = { diff, retentionPreview, planDeletion };
