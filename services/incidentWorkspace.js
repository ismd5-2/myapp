"use strict";

const crypto = require("node:crypto");
const Incident = require("../models/Incident");
const Group = require("../models/IncidentGroup");
const Batch = require("../models/IncidentBatch");
const Event = require("../models/IncidentEvent");
const Attempt = require("../models/IncidentAttempt");
const AppError = require("./appError");
const audit = require("./audit");
const trashService = require("./trash");

const { incidentSummary } = require("./incidentSummary");

const MAX_SELECTION = 5000;
const DATE_TTL = 300_000;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const TERMINAL_REPAIR = ["running", "observing", "unknown"];
const STATUSES = new Set(["open", "investigating", "monitoring", "resolved", "ignored"]);
const invalid = () => new AppError(400, "errors.validation");
const conflict = () => new AppError(409, "incidents_v2.conflict");
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function normalize(text) {
  return typeof text === "string"
    ? text
        .replace(UUID, "{id}")
        .replace(/\b[0-9a-f]{24}\b/gi, "{id}")
        .replace(/\b(request[-_ ]?id|correlation[-_ ]?id)\s*[:=]\s*[\w.-]+/gi, "$1={id}")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase()
        .slice(0, 800)
    : "";
}
function groupKey(sample, fallbackHost = "") {
  if (!sample || typeof sample !== "object") return "";
  const host = String(sample.host || fallbackHost)
    .trim()
    .toLowerCase()
    .slice(0, 100);
  const normalizedPath = normalize(typeof sample.path === "string" ? sample.path.split("?")[0] : "").replace(
    /\/\d+(?=\/|$)/g,
    "/{id}"
  );
  const scope = normalize(sample.module) || normalizedPath;
  const environment = normalize(sample.environment);
  const method = normalize(sample.method);
  const status = Number(sample.statusCode) || 0;
  const label = normalize(sample.message);
  // Older records may only identify the event emitted by the request policy.
  // Keep an unknown origin separate from every known host.
  if (label === "security.sensitive_path_probe" && normalizedPath && method && (!status || status === 404))
    return digest(["sensitive-path-policy-v1", host, environment, method]);
  if (label === "request.rejected" && normalizedPath && method && status >= 400 && status < 500) {
    const reason = typeof sample.key === "string" ? sample.key.trim() : "";
    if (/^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/.test(reason) && reason.length <= 120)
      return digest(["rejection-policy-v1", host, environment, method, normalizedPath, status, reason]);
  }
  const kind = normalize(sample.error?.name);
  const code = normalize(sample.error?.code);
  const cause = normalize(sample.error?.message);
  // A status code or a generic title alone is not an identified failure.
  if (!host || !scope || !cause || (!code && !kind) || /^(error|unknown|internal server error)$/.test(cause)) return "";
  return digest(["v1", host, environment, scope, normalizedPath, method, status, kind, code, cause, label]);
}
const rev = row => digest([row.status, row.episode, row.count, row.updatedAt]);
const groupReview = rows => digest(rows.map(row => [String(row._id), rev(row)]).sort());

function allowed(req, grant = "incidents.write") {
  if (!require("./adminPermissions").can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
function filterFrom(value, viewer) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const allowed = new Set([
    "status",
    "severity",
    "q",
    "module",
    "host",
    "code",
    "from",
    "to",
    "release",
    "group",
    "assignment"
  ]);
  if (Object.entries(value).some(([key, item]) => !allowed.has(key) || typeof item !== "string" || item.length > 200))
    throw invalid();
  return require("./incidents").filterFor(value, viewer);
}
function isKey(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

async function propose(req, input = {}) {
  allowed(req);
  const filter = filterFrom(input.filters || {}, req.user._id);
  const active = new Set(await Group.distinct("_id"));
  const rows = await Incident.find(filter)
    .sort({ lastSeenAt: -1, _id: -1 })
    .limit(MAX_SELECTION + 1)
    .select("title module host sample code count firstSeenAt lastSeenAt releaseSha status episode updatedAt")
    .lean();
  if (rows.length > MAX_SELECTION) throw new AppError(413, "admin_roadmap.selection_limit");
  const candidates = new Map();
  for (const row of rows) {
    const key = groupKey(row.sample, row.host);
    if (!key || active.has(key)) continue;
    const matching = candidates.get(key) || [];
    matching.push(row);
    candidates.set(key, matching);
  }
  return {
    scanned: rows.length,
    groups: [...candidates.entries()]
      .filter(([, members]) => members.length > 1)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 100)
      .map(([key, members]) => ({
        key,
        revision: groupReview(members),
        title: members[0].title,
        records: members.length,
        count: members.reduce((sum, row) => sum + (row.count || 0), 0),
        members: members.map(({ sample, ...rest }) => ({
          ...rest,
          summaryText: incidentSummary(rest.title, sample, req.t)
        }))
      }))
  };
}

async function approve(req, input = {}) {
  allowed(req);
  if (!isKey(input.key) || !isKey(input.revision)) throw invalid();
  const filter = filterFrom(input.filters || {}, req.user._id);
  return audit.transaction(
    req,
    { action: "incident.group", resource: "incident_group", target: input.key },
    async ({ session, afterCommit }) => {
      const exists = await Group.exists({ _id: input.key }).session(session);
      if (exists) return { key: input.key, grouped: true };
      const rows = await Incident.find(filter)
        .sort({ lastSeenAt: -1, _id: -1 })
        .limit(MAX_SELECTION + 1)
        .select("host sample status episode count updatedAt")
        .session(session)
        .lean();
      if (rows.length > MAX_SELECTION) throw new AppError(413, "admin_roadmap.selection_limit");
      const members = rows.filter(row => groupKey(row.sample, row.host) === input.key);
      if (members.length < 2 || groupReview(members) !== input.revision) throw conflict();
      await Group.updateOne(
        { _id: input.key },
        { $setOnInsert: { approvedBy: req.user._id } },
        { upsert: true, session }
      );
      // Group membership is a projection. Leave history, IDs and revisions in place.
      await Incident.collection.updateMany(
        { _id: { $in: members.map(row => row._id) } },
        { $set: { normalizedGroup: input.key } },
        { session }
      );
      afterCommit(() => require("./incidents").publish({ type: "groups" }));
      return { key: input.key, records: members.length, grouped: true };
    }
  );
}

async function split(req, key) {
  allowed(req);
  if (!isKey(key)) throw invalid();
  return audit.transaction(
    req,
    { action: "incident.ungroup", resource: "incident_group", target: key },
    async ({ session, afterCommit }) => {
      await Group.deleteOne({ _id: key }, { session });
      afterCommit(() => require("./incidents").publish({ type: "groups" }));
      return { key, grouped: false };
    }
  );
}

const MUTE_MINUTES = [15, 60, 240, 1440];

async function muteGroup(req, key, input = {}) {
  allowed(req);
  if (
    !isKey(key) ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    ![0, ...MUTE_MINUTES].includes(input.minutes) ||
    typeof input.reason !== "string" ||
    input.reason.trim().length > 300 ||
    (input.minutes && !input.reason.trim())
  )
    throw invalid();
  return audit.transaction(
    req,
    result => ({
      action: "incident.group_mute",
      resource: "incident_group",
      target: key,
      before: result.before,
      after: result.after
    }),
    async ({ session, afterCommit }) => {
      const group = await Group.findById(key).session(session).lean();
      if (!group) throw new AppError(404, "errors.not_found");
      const revision = group.muteRevision ?? 0;
      if (revision !== input.revision) throw conflict();
      const before = { mutedUntil: group.mutedUntil || null, muteReason: group.muteReason || "" };
      const after = {
        mutedUntil: input.minutes ? new Date(Date.now() + input.minutes * 60000) : null,
        muteReason: input.minutes ? require("./logger").clean(input.reason.trim()) : ""
      };
      await Group.updateOne({ _id: key }, { $set: after, $inc: { muteRevision: 1 } }, { session });
      afterCommit(() => require("./incidents").publish({ type: "groups" }));
      return { before, after, revision: revision + 1 };
    }
  );
}

async function alertMuted(sample, now = new Date()) {
  if (Group.db.readyState !== 1) return false;
  const key = groupKey(sample, require("node:os").hostname());
  if (!key) return false;
  // A Mongo outage must not suppress the SMTP alert for that outage.
  return Group.exists({ _id: key, mutedUntil: { $gt: now } })
    .maxTimeMS(800)
    .then(Boolean, () => false);
}

async function previewBatch(req, input = {}) {
  allowed(req);
  const trash = input.action === "trash";
  if (input.action !== undefined && !["trash", "status"].includes(input.action)) throw invalid();
  if (trash) allowed(req, "trash.write");
  if (
    (!trash && !STATUSES.has(input.status)) ||
    typeof (input.note ?? "") !== "string" ||
    (input.note?.length || 0) > 500
  )
    throw invalid();
  let filter;
  if (input.all === true) filter = filterFrom(input.filters || {}, req.user._id);
  else {
    if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > MAX_SELECTION) throw invalid();
    for (const id of input.ids) require("./validation").objectId(id);
    filter = { _trash: { $exists: false }, _id: { $in: [...new Set(input.ids)] } };
  }
  const cutoff = new Date();
  const scope = { $and: [filter, { updatedAt: { $lte: cutoff } }] };
  if (trash) scope.$and.push({ status: "resolved", resolvedAt: { $type: "date" } });
  const last = await Incident.findOne(scope).sort({ _id: -1 }).select("_id").lean();
  if (last) scope.$and.push({ _id: { $lte: last._id } });
  const total = await Incident.countDocuments(scope);
  if (!total) throw new AppError(400, trash ? "admin_roadmap.trash_empty" : "errors.validation");
  // Large selections keep a server-built scope, not an unbounded BSON array.
  if (trash || total > MAX_SELECTION) {
    const batch = await Batch.create({
      actor: req.user._id,
      target: trash ? "trash" : input.status,
      note: require("./logger").clean(input.note || ""),
      scope,
      cutoff,
      total,
      result: { updated: 0, skipped: 0, unchanged: 0 },
      expiresAt: new Date(Date.now() + DATE_TTL)
    });
    return { id: String(batch._id), total, status: batch.target, chunked: true, step: 0 };
  }
  const rows = await Incident.find(scope).select("status count episode updatedAt").lean();
  const batch = await Batch.create({
    actor: req.user._id,
    target: input.status,
    note: require("./logger").clean(input.note || ""),
    selection: rows.map(row => ({ incident: row._id, revision: rev(row) })),
    expiresAt: new Date(Date.now() + DATE_TTL)
  });
  return { id: String(batch._id), total: rows.length, status: batch.target };
}

async function applyBatch(req, id, input = {}) {
  allowed(req);
  require("./validation").objectId(id);
  const selector = { _id: id, actor: req.user._id, expiresAt: { $gt: new Date() } };
  const prior = await Batch.findOne(selector).select("result scope target").lean();
  if (!prior) throw conflict();
  if (prior.scope) return applyScopedBatch(req, selector, prior.target, input);
  if (prior.result?.updated !== undefined) return prior.result;
  return audit.transaction(
    req,
    result => ({ action: "incident.bulk_status", resource: "incident_batch", target: id, metadata: result }),
    async ({ session, afterCommit }) => {
      const batch = await Batch.findOne(selector).session(session).lean();
      if (!batch) throw conflict();
      if (batch.result?.updated !== undefined) return batch.result;
      const ids = batch.selection.map(row => row.incident);
      const rows = await Incident.find({ _id: { $in: ids }, _trash: { $exists: false } })
        .session(session)
        .lean();
      const selected = new Map(batch.selection.map(row => [String(row.incident), row.revision]));
      const busy = new Set(
        (
          await Attempt.distinct("incident", {
            incident: { $in: ids },
            status: { $in: TERMINAL_REPAIR }
          }).session(session)
        ).map(String)
      );
      const updates = [];
      let unchanged = 0;
      for (const row of rows) {
        if (busy.has(String(row._id)) || rev(row) !== selected.get(String(row._id))) continue;
        if (row.status === batch.target) unchanged++;
        else updates.push(row);
      }
      if (updates.length) {
        const now = new Date();
        const resolved = batch.target === "resolved";
        await Incident.updateMany(
          { _id: { $in: updates.map(row => row._id) }, _trash: { $exists: false } },
          {
            $set: {
              status: batch.target,
              resolvedAt: resolved ? now : null,
              resolvedBy: resolved ? req.user._id : null
            }
          },
          { session }
        );
        await Event.insertMany(
          updates.map(row => ({
            _id: String(row._id) + ":bulk:" + id,
            incident: row._id,
            episode: row.episode || 1,
            type: "status",
            actor: req.user._id,
            data: { status: batch.target, previous: row.status, note: batch.note, batchId: id },
            createdAt: now
          })),
          { session }
        );
      }
      const result = { updated: updates.length, skipped: ids.length - updates.length - unchanged, unchanged };
      await Batch.updateOne(
        { _id: id },
        { $set: { result, expiresAt: new Date(Date.now() + 86400_000) } },
        { session }
      );
      if (updates.length) afterCommit(() => require("./incidents").publish({ type: "bulk_status", batchId: id }));
      return result;
    }
  );
}

async function applyScopedBatch(req, selector, target, input) {
  if (!Number.isSafeInteger(input.step) || input.step < 0) throw invalid();
  const trash = target === "trash";
  if (trash) {
    allowed(req, "trash.write");
    // Provider registration creates indexes and must finish before the transaction reads incidents.
    await trashService.ensureProvider("core.incidents");
  }
  return audit.transaction(
    req,
    result => ({
      action: "incident.bulk_apply",
      resource: "incident_batch",
      target: String(selector._id),
      metadata: result
    }),
    async ({ session, afterCommit }) => {
      const batch = await Batch.findOne(selector).session(session).lean();
      if (!batch) throw conflict();
      const reply = () => ({ ...batch.result, done: batch.done, step: batch.step, total: batch.total });
      // Replaying an acknowledged or lost chunk returns its durable progress.
      if (batch.done || input.step < batch.step) return reply();
      if (input.step !== batch.step) throw conflict();
      const filter = { $and: [batch.scope, ...(batch.cursor ? [{ _id: { $gt: batch.cursor } }] : [])] };
      const rows = await Incident.find(filter).sort({ _id: 1 }).limit(100).session(session).lean();
      const busy = new Set(
        (
          await Attempt.distinct("incident", {
            incident: { $in: rows.map(row => row._id) },
            status: { $in: TERMINAL_REPAIR }
          }).session(session)
        ).map(String)
      );
      const now = new Date();
      let updated = 0,
        skipped = 0,
        unchanged = 0;
      for (const row of rows) {
        if (busy.has(String(row._id))) {
          skipped++;
          continue;
        }
        if (trash) {
          await trashService.discard("core.incidents", { _id: row._id, updatedAt: row.updatedAt }, req, false, {
            session,
            afterCommit
          });
          updated++;
        } else if (row.status === batch.target) unchanged++;
        else {
          await Incident.updateOne(
            { _id: row._id, updatedAt: row.updatedAt },
            {
              $set: {
                status: batch.target,
                resolvedAt: batch.target === "resolved" ? now : null,
                resolvedBy: batch.target === "resolved" ? req.user._id : null
              }
            },
            { session }
          );
          await Event.create(
            [
              {
                _id: String(row._id) + ":bulk:" + String(batch._id),
                incident: row._id,
                episode: row.episode || 1,
                type: "status",
                actor: req.user._id,
                data: { status: batch.target, previous: row.status, note: batch.note, batchId: String(batch._id) },
                createdAt: now
              }
            ],
            { session }
          );
          updated++;
        }
      }
      batch.processed += rows.length;
      if (rows.length) batch.cursor = rows.at(-1)._id;
      const more =
        rows.length === 100 &&
        (await Incident.exists({ $and: [batch.scope, { _id: { $gt: batch.cursor } }] }).session(session));
      batch.done = !more;
      batch.step++;
      batch.result = {
        updated: batch.result.updated + updated,
        unchanged: batch.result.unchanged + unchanged,
        skipped: batch.result.skipped + skipped + (batch.done ? Math.max(0, batch.total - batch.processed) : 0)
      };
      await Batch.updateOne(
        { _id: batch._id },
        {
          $set: {
            cursor: batch.cursor,
            processed: batch.processed,
            done: batch.done,
            step: batch.step,
            result: batch.result,
            expiresAt: new Date(Date.now() + 86400_000)
          }
        },
        { session }
      );
      if (updated)
        afterCommit(() => require("./incidents").publish({ type: "bulk_status", batchId: String(batch._id) }));
      return reply();
    }
  );
}

module.exports = { groupKey, muteGroup, alertMuted, propose, approve, split, previewBatch, applyBatch };
