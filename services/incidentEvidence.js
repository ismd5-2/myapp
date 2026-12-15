"use strict";

const Incident = require("../models/Incident");
const Evidence = require("../models/IncidentEvidence");
const AuditLog = require("../models/AuditLog");
const SystemLog = require("../models/SystemLog");
const AppError = require("./appError");
const access = require("./adminPermissions");
const validation = require("./validation");
const audit = require("./audit");

const sources = { audit: { model: AuditLog, grant: "audit.read" }, system: { model: SystemLog, grant: "system.read" } };
const invalid = () => new AppError(400, "errors.validation");
const missing = () => new AppError(404, "errors.not_found");
const denied = () => new AppError(403, "errors.forbidden");
const conflict = () => new AppError(409, "incidents_v2.conflict");
const DAY = 86400000;
const clean = (value, max) => require("./logger").clean(value).slice(0, max);

function source(type) {
  if (typeof type !== "string" || !Object.hasOwn(sources, type)) throw invalid();
  return sources[type];
}

async function exists(id) {
  if (!(await Incident.exists({ _id: validation.objectId(id), _trash: { $exists: false } }))) throw missing();
}

async function list(user, incidentId, query = {}) {
  if (!access.can(user, "incidents.read")) throw denied();
  const kinds = Object.keys(sources).filter(type => access.can(user, sources[type].grant));
  await exists(incidentId);
  const limit = validation.integer(query.limit, { min: 1, max: 100, fallback: 50 });
  const offset = require("./tablePresentation").offset(query, limit);
  if (offset === null) throw invalid();
  const filter = { incidentId, recordType: { $in: kinds } };
  const [rows, total] = await Promise.all([
    Evidence.find(filter).sort({ _id: -1 }).skip(offset).limit(limit).lean(),
    Evidence.countDocuments(filter)
  ]);
  const found = new Set();
  await Promise.all(
    kinds.map(async type => {
      const records = rows.filter(row => row.recordType === type).map(row => row.recordId);
      if (!records.length) return;
      for (const key of await sources[type].model.distinct("_id", { _id: { $in: records } }))
        found.add(type + ":" + key);
    })
  );
  return {
    items: rows.map(row => ({ ...row, available: found.has(row.recordType + ":" + row.recordId) })),
    total
  };
}

async function save(req, incidentId, input = {}) {
  const from = source(input.recordType);
  if (!access.can(req.user, "incidents.write") || !access.can(req.user, from.grant)) throw denied();
  await exists(incidentId);
  const recordId = validation.objectId(input.recordId);
  const revision = input.revision;
  const note = validation.text(input.note, { max: 500 });
  const reason = validation.text(input.reason, { max: 240 });
  if (!Number.isSafeInteger(revision) || revision < 0 || note === null || reason === null) throw invalid();
  const changeHold = Object.hasOwn(input, "holdUntil");
  let holdUntil = null;
  if (changeHold) {
    if (!access.can(req.user, "retention.write")) throw denied();
    if (!reason) throw invalid();
    if (input.holdUntil !== null) {
      holdUntil = new Date(input.holdUntil);
      if (
        typeof input.holdUntil !== "string" ||
        !Number.isFinite(+holdUntil) ||
        holdUntil <= new Date() ||
        +holdUntil > Date.now() + 365 * DAY
      )
        throw invalid();
    }
  }

  const identity = { incidentId, recordType: input.recordType, recordId };
  return audit.transaction(
    req,
    result => ({
      action: "incident.evidence_updated",
      resource: "incident",
      target: incidentId,
      metadata: { recordType: identity.recordType, recordId, revision: result.revision, holdUntil: result.holdUntil }
    }),
    async ({ session }) => {
      // Updating this document serializes competing holds and conflicts with source deletion.
      const original = await from.model
        .findOneAndUpdate(
          { _id: recordId },
          { $inc: { evidenceRevision: 1 } },
          { session, returnDocument: "after", timestamps: false }
        )
        .select("action message time createdAt")
        .lean();
      if (!original) throw missing();
      const existing = await Evidence.findOne(identity).session(session).lean();
      if ((existing?.revision || 0) !== revision) throw conflict();
      const row = await Evidence.findOneAndUpdate(
        identity,
        {
          $set: {
            note: clean(note, 500),
            reason: clean(reason, 240),
            actor: req.user._id,
            ...(changeHold ? { holdUntil } : {})
          },
          $setOnInsert: {
            label: clean(original.action || original.message || "", 160),
            occurredAt: original.time || original.createdAt
          },
          $inc: { revision: 1 }
        },
        { upsert: true, returnDocument: "after", session, setDefaultsOnInsert: false }
      ).lean();
      if (changeHold) {
        const max = await Evidence.findOne({
          recordType: identity.recordType,
          recordId,
          holdUntil: { $gt: new Date() }
        })
          .sort({ holdUntil: -1 })
          .select("holdUntil")
          .session(session)
          .lean();
        await from.model.updateOne(
          { _id: recordId },
          { $set: { evidenceHoldUntil: max?.holdUntil || null } },
          { session, timestamps: false }
        );
      }
      return row;
    }
  );
}
module.exports = { list, save };
