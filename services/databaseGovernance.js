"use strict";

const tablePresentation = require("./tablePresentation");
const mongoose = require("mongoose");
const { ObjectId, EJSON } = require("bson");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const explorer = require("./databaseExplorer");
const permissions = require("./permissionEngine");
const backup = require("./backup");
const config = require("./config");
const { sanitize } = require("./auditSanitizer");
const Approval = require("../models/DatabaseRestoreApproval");
const Revision = require("../models/DatabaseDocumentRevision");
const Audit = require("../models/AuditLog");

const REQUEST_LIFETIME_MS = 24 * 60 * 60 * 1000;
const EVIDENCE_LIFETIME_MS = 90 * 86400000;
const MAX_PAGE = 20;
let approvalIndexes;
function ensureGovernanceIndexes() {
  if (!approvalIndexes)
    approvalIndexes = Approval.createIndexes().catch(error => {
      approvalIndexes = null;
      throw error;
    });
  return approvalIndexes;
}
const fail = (status = 400, key = "errors.validation") => {
  throw new AppError(status, key);
};
function actor(req) {
  const value = req?.user?._id;
  if (!value || !ObjectId.isValid(String(value))) fail(403, "errors.forbidden");
  return new ObjectId(String(value));
}
function need(req, grant) {
  if (!permissions.can(req.user, grant)) fail(403, "errors.forbidden");
}
function id(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/.test(value)) fail();
  return new ObjectId(value);
}
function reason(value) {
  if (typeof value !== "string" || value.trim().length < 12 || value.trim().length > 240) fail();
  const clean = value.trim();
  // Do not store operator-supplied credentials, HTML or potentially secret key=value pairs.
  if (/[<>]/.test(clean) || /(token|password|secret|authorization|cookie)\s*[:=]/i.test(clean)) fail();
  return clean;
}
function page(input) {
  const limit = input?.limit === undefined ? 10 : Number(input.limit);
  const cursor = input?.cursor === undefined ? 0 : Number(input.cursor);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_PAGE ||
    !Number.isInteger(cursor) ||
    cursor < 0 ||
    cursor > 100000
  )
    fail();
  return { limit, cursor };
}
function publicApproval(row) {
  return {
    id: String(row._id),
    database: row.database,
    collection: row.collectionName,
    documentId: row.documentId,
    backupId: row.backupId,
    revision: row.revision,
    reason: row.reason,
    status: row.status,
    requestedBy: String(row.requestedBy),
    approvedBy: row.approvedBy ? String(row.approvedBy) : null,
    executedBy: row.executedBy ? String(row.executedBy) : null,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    approvedAt: row.approvedAt,
    executedAt: row.executedAt,
    result: row.result
  };
}
function snapshotReady(row, scope, documentId, now = new Date()) {
  if (
    !row ||
    row.database !== scope.database ||
    row.collectionName !== scope.collection ||
    row.documentId !== documentId ||
    !row.before ||
    row.expiresAt <= now
  )
    fail(409, "errors.conflict");
}
async function audit(session, req, action, row, extra = {}) {
  await Audit.create(
    [
      {
        actor: actor(req),
        requestId: String(req.id || "").slice(0, 160),
        action: "database.db4_" + action,
        resource: "database",
        target: row.database + "." + row.collectionName,
        metadata: {
          approvalId: String(row._id),
          backupId: row.backupId,
          documentId: row.documentId,
          ...extra
        }
      }
    ],
    { session }
  );
}
async function list(input, connection = mongoose.connection) {
  const scope = {
    database: explorer.validateDatabase(input.database),
    collection: documents.safeCollection(input.collection)
  };
  await documents.target(scope, connection);
  const filter = { database: scope.database, collectionName: scope.collection };
  const search = tablePresentation.pattern(input.q);
  if (search) filter.$or = ["documentId", "backupId", "status"].map(field => ({ [field]: search }));
  return governancePage(Approval, filter, input, publicApproval);
}

async function governancePage(model, filter, input, serialize, projection) {
  const { limit, cursor } = page(input);
  const start = tablePresentation.offset(input, limit);
  const query = model
    .find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip(start ?? cursor);
  if (projection) query.select(projection);
  if (start !== null) {
    const [items, total] = await Promise.all([query.limit(limit).lean(), model.countDocuments(filter)]);
    return { items: items.map(serialize), total };
  }
  const rows = await query.limit(limit + 1).lean();
  return {
    items: rows.slice(0, limit).map(serialize),
    nextCursor: rows.length > limit ? String(cursor + limit) : null
  };
}
async function overview(input, connection = mongoose.connection, user = null) {
  if (!permissions.can(user, "backups.read")) fail(403, "errors.forbidden");
  const scope = {
    database: explorer.validateDatabase(input.database),
    collection: documents.safeCollection(input.collection)
  };
  await documents.target(scope, connection);
  const items = await backup.list();
  const last = config.get("backup_last_verification") || null;
  return {
    backups: items.slice(0, 15).map(item => ({
      id: item.id,
      createdAt: item.createdAt || null,
      sizeBytes: Number(item.sizeBytes || 0),
      formatVersion: item.formatVersion || null
    })),
    backupCount: items.length,
    latestVerification:
      last && typeof last === "object"
        ? {
            success: last.success === true,
            checkedAt: last.checkedAt || null,
            documents: Number(last.documents || 0),
            recoveryReady: last.recoveryReady === true
          }
        : null,
    snapshotRetentionDays: 30,
    approvalExpiryHours: 24,
    approvalEvidenceDays: 90,
    backupManagedIn: "/admin",
    backupFullRestoreAvailable: false
  };
}
async function auditTrail(input, connection = mongoose.connection) {
  const scope = {
    database: explorer.validateDatabase(input.database),
    collection: documents.safeCollection(input.collection)
  };
  await documents.target(scope, connection);
  const filter = { resource: "database", target: scope.database + "." + scope.collection };
  const search = tablePresentation.pattern(input.q);
  if (search) filter.$or = ["action", "requestId"].map(field => ({ [field]: search }));
  return governancePage(
    Audit,
    filter,
    input,
    item => ({
      id: String(item._id),
      actor: item.actor ? String(item.actor) : null,
      action: item.action,
      target: item.target,
      createdAt: item.createdAt,
      requestId: item.requestId,
      metadata: sanitize(item.metadata)
    }),
    "actor action target metadata requestId createdAt"
  );
}
async function requestRestore(req, connection = mongoose.connection) {
  const body = req.body || {};
  const scope = {
    database: explorer.validateDatabase(body.database),
    collection: documents.safeCollection(body.collection, true)
  };
  const { col } = await documents.target(scope, connection, true);
  const requester = actor(req);
  await ensureGovernanceIndexes();
  const backupId = id(body.backupId);
  const documentId = EJSON.stringify(documents.decodeId(body.id));
  const explanation = reason(body.reason);
  const revision = body.revision;
  if (revision !== null && (typeof revision !== "string" || !/^[0-9a-f]{64}$/.test(revision))) fail();
  const saved = await Revision.findOne({ _id: backupId }).lean();
  snapshotReady(saved, scope, documentId);
  const current = await col.findOne(
    { _id: documents.decodeId(body.id) },
    { promoteValues: false, bsonRegExp: true, maxTimeMS: 2500 }
  );
  if (documents.version(current) !== revision) fail(409, "errors.conflict");
  const now = Date.now();
  const record = {
    ...scope,
    collectionName: scope.collection,
    documentId,
    backupId: String(backupId),
    revision,
    reason: explanation,
    requestedBy: requester,
    status: "pending",
    expiresAt: new Date(Math.min(now + REQUEST_LIFETIME_MS, saved.expiresAt.getTime())),
    purgeAt: new Date(now + EVIDENCE_LIFETIME_MS)
  };
  delete record.collection;
  const session = await connection.startSession();
  let created;
  try {
    await session.withTransaction(async () => {
      const result = await Approval.create([record], { session });
      created = result[0];
      await audit(session, req, "restore_requested", created);
    });
  } finally {
    await session.endSession();
  }
  return publicApproval(created);
}
async function decide(req, operation, connection = mongoose.connection) {
  if (!["approve", "reject"].includes(operation)) fail();
  const approver = actor(req),
    key = id(req.body?.approvalId),
    now = new Date();
  const session = await connection.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const row = await Approval.findOne({ _id: key }).session(session);
      if (!row || row.status !== "pending" || row.expiresAt <= now) fail(409, "errors.conflict");
      if (String(row.requestedBy) === String(approver)) fail(403, "errors.forbidden");
      await documents.target({ database: row.database, collection: row.collectionName }, connection, true);
      const result = await Approval.updateOne(
        { _id: key, status: "pending", expiresAt: { $gt: now } },
        {
          $set: {
            status: operation === "approve" ? "approved" : "rejected",
            approvedBy: approver,
            approvedAt: now
          }
        },
        { session }
      );
      if (result.modifiedCount !== 1) fail(409, "errors.conflict");
      await audit(session, req, "restore_" + operation, row);
      updated = await Approval.findById(key).session(session).lean();
    });
  } finally {
    await session.endSession();
  }
  return publicApproval(updated);
}
async function execute(req, connection = mongoose.connection) {
  need(req, "database.write");
  const executor = actor(req),
    key = id(req.body?.approvalId);
  const row = await Approval.findOne({ _id: key }).lean();
  if (
    !row ||
    row.status !== "approved" ||
    row.expiresAt <= new Date() ||
    !row.approvedBy ||
    String(row.approvedBy) === String(row.requestedBy)
  )
    fail(409, "errors.conflict");
  const currentApproval = { _id: key, status: "approved", approvedBy: row.approvedBy };
  try {
    const outcome = await documents.mutate(
      {
        ...req,
        body: {
          database: row.database,
          collection: row.collectionName,
          id: row.documentId,
          revision: row.revision,
          backupId: row.backupId
        }
      },
      "restore",
      connection,
      async (session, result) => {
        const update = await Approval.updateOne(
          { ...currentApproval, expiresAt: { $gt: new Date() } },
          {
            $set: {
              status: "executed",
              executedBy: executor,
              executedAt: new Date(),
              result: { backupId: result.backupId, revision: result.revision }
            }
          },
          { session }
        );
        if (update.modifiedCount !== 1) fail(409, "errors.conflict");
        await audit(session, req, "restore_claimed", row);
      }
    );
    return { approvalId: String(key), status: "executed", revision: outcome.revision };
  } catch (error) {
    if (error.revisionConflict)
      await Approval.updateOne(currentApproval, {
        $set: { status: "failed", executedBy: executor, executedAt: new Date() }
      }).catch(() => {});
    throw error;
  }
}
module.exports = {
  list,
  overview,
  auditTrail,
  requestRestore,
  decide,
  execute,
  reason,
  page,
  snapshotReady,
  publicApproval
};
