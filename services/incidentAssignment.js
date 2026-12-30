"use strict";
const Incident = require("../models/Incident");
const User = require("../models/User");
const PermissionRole = require("../models/PermissionRole");
const Event = require("../models/IncidentEvent");
const permissions = require("./adminPermissions");
const { transaction } = require("./audit");
const { objectId } = require("./validation");
const AppError = require("./appError");

const WRITE = "incidents.write";
const ACTIVE = {
  status: { $nin: ["disabled", "banned"] },
  active: { $ne: false },
  "permissions.login": { $ne: false }
};
const INVALID = () => new AppError(400, "errors.validation");
const CONFLICT = () => new AppError(409, "incidents_v2.assignment_conflict");

function authorize(req) {
  if (!permissions.can(req?.user, WRITE)) throw new AppError(403, "errors.forbidden");
}

async function candidates(req, query = "") {
  authorize(req);
  if (typeof query !== "string" || query.length > 80) throw INVALID();
  const roles = await PermissionRole.distinct("key", { grants: WRITE, _trash: { $exists: false } });
  const eligible = {
    $or: [{ role: "admin" }, { "permissions.admin": WRITE }, { "permissions.roles": { $in: roles } }]
  };
  const value = query.trim();
  const term = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const search = term ? { $or: ["name", "username"].map(key => ({ [key]: { $regex: term, $options: "i" } })) } : {};
  const rows = await User.find({ ...ACTIVE, $and: [eligible, search] })
    .select("name username role permissions.admin permissions.roles")
    .sort({ name: 1, _id: 1 })
    .limit(41)
    .maxTimeMS(1500)
    .lean();
  return {
    items: rows
      .slice(0, 40)
      .filter(user => permissions.can(user, WRITE))
      .map(({ _id, name, username }) => ({ _id, name, username })),
    more: rows.length > 40
  };
}

function parseDeadline(value) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) throw INVALID();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value || date.getUTCFullYear() < 1970) throw INVALID();
  return date;
}

async function save(req, id, input) {
  authorize(req);
  objectId(id);
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw INVALID();
  const claim = input.claim === true;
  if (claim && (input.assignee !== undefined || input.dueAt !== undefined)) throw INVALID();
  if (!claim && input.assignee !== null && typeof input.assignee !== "string") throw INVALID();
  const assignee = claim ? objectId(req.user._id) : input.assignee === null ? null : objectId(input.assignee);
  const deadline = claim ? null : parseDeadline(input.dueAt);
  const updated = await transaction(
    req,
    result => ({
      action: "incident.assignment",
      resource: "incident",
      target: id,
      before: result.before,
      after: result.after
    }),
    async ({ session, afterCommit }) => {
      const item = await Incident.findOne({ _id: id, _trash: { $exists: false } })
        .select("assignee dueAt assignmentRevision episode status")
        .session(session)
        .lean();
      if (!item) throw new AppError(404, "errors.not_found");
      const revision = item.assignmentRevision ?? 0;
      if (revision !== input.revision) throw CONFLICT();
      // Read ownership and deadline inside the audited transaction, including on a write-conflict retry.
      if (claim && (item.assignee || ["resolved", "ignored"].includes(item.status)))
        throw new AppError(409, "incidents_v2.claim_unavailable");
      if (assignee) {
        const user = await User.findOne({ ...ACTIVE, _id: assignee })
          .select("role permissions.admin permissions.roles")
          .session(session)
          .lean();
        if (!permissions.can(user, WRITE)) throw new AppError(400, "incidents_v2.assignment_ineligible");
      }
      const before = { assignee: item.assignee || null, dueAt: item.dueAt || null };
      const after = { assignee, dueAt: claim ? before.dueAt : deadline };
      const fence =
        revision === 0
          ? { $or: [{ assignmentRevision: 0 }, { assignmentRevision: { $exists: false } }] }
          : { assignmentRevision: revision };
      const result = await Incident.updateOne(
        { _id: id, _trash: { $exists: false }, ...fence },
        { $set: after, $inc: { assignmentRevision: 1 } },
        { session }
      );
      if (result.modifiedCount !== 1) throw CONFLICT();
      await Event.create(
        [
          {
            _id: id + ":assignment:" + (revision + 1),
            incident: id,
            episode: item.episode || 1,
            type: "assignment",
            actor: req.user._id,
            data: { before, after }
          }
        ],
        { session }
      );
      afterCommit(() => require("./incidents").publish({ id, type: "assignment" }));
      return { before, after, revision: revision + 1 };
    }
  );
  return { ...updated.after, revision: updated.revision };
}

module.exports = { candidates, save };
