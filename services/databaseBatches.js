"use strict";

const { createHash } = require("node:crypto");
const mongoose = require("mongoose");
const { serialize, deserialize, EJSON, ObjectId, Long, Decimal128 } = require("bson");
const documents = require("./databaseDocuments");
const jobs = require("./databaseJobs");
const permissions = require("./permissionEngine");
const policy = require("./adminEditorPolicy");
const workbench = require("./databaseWorkbench");
const Revision = require("../models/DatabaseDocumentRevision");
const Audit = require("../models/AuditLog");
const { check, need, objectId, own, scope } = jobs;

const KIND = "database.documents.batch";
const MAX_RECORDS = 500,
  CHUNK = 20,
  TTL = 30 * jobs.DAY;
const RAW = { promoteValues: false, bsonRegExp: true, maxTimeMS: 3000 };
const actions = new Set(["add", "set", "rename", "unset", "restore", "rollback"]);
const immutable = new Set([
  "databasedocumentrevisions",
  "databaserestoreapprovals",
  "auditlogs",
  "operationlocks",
  "corejobs",
  "systemtasks",
  "users",
  "configs",
  "addonlimitpolicies"
]);
const keyOf = value => EJSON.stringify(value, { relaxed: !(value instanceof mongoose.mongo.Long) });
function hash(doc) {
  return doc ? createHash("sha256").update(serialize(doc)).digest("hex") : null;
}
function priorVersion(doc) {
  return doc ? documents.version(deserialize(serialize(doc))) : null;
}
function validField(name) {
  check(typeof name === "string" && !["_id", "_bsontype"].includes(name) && !name.includes("."));
  workbench.field(name);
  return name;
}
function safe(name) {
  try {
    validField(name);
    return true;
  } catch {
    return false;
  }
}
function operation(body) {
  const { op } = body;
  check(actions.has(op));
  if (op === "rollback") return { op };
  if (op === "restore") {
    check(Array.isArray(body.fields) && body.fields.length > 0 && body.fields.length <= 20);
    return { op, fields: [...new Set(body.fields.map(validField))] };
  }
  const field = validField(body.field);
  if (op === "rename") {
    const to = validField(body.to);
    check(to !== field);
    return { op, field, to };
  }
  if (op === "unset") return { op, field };
  check(Object.hasOwn(body, "value") && JSON.stringify(body.value).length <= 4096);
  const value = documents.patchBody({ set: { [field]: body.value } }).set[field];
  check(
    value === null ||
      ["string", "number", "boolean"].includes(typeof value) ||
      value instanceof Date ||
      value instanceof ObjectId ||
      value instanceof Long ||
      value instanceof Decimal128
  );
  check(!(value instanceof Date) || Number.isFinite(+value));
  check(typeof value !== "number" || Number.isFinite(value));
  check(typeof value !== "string" || documents.mask({ [field]: value })[field] === value);
  return { op, field, encoded: serialize({ value }).toString("base64") };
}
async function target(user, input, writing = true) {
  check(!immutable.has(String(input.collection).toLowerCase()), 403);
  return policy.run(user, () => documents.target(input, mongoose.connection, writing));
}
function masked(doc, fields) {
  const visible = documents.mask(doc);
  const output = {};
  for (const name of fields) {
    if (Object.hasOwn(doc, name))
      output[name] = Object.hasOwn(visible, name) ? JSON.stringify(visible[name]).slice(0, 240) : "…";
  }
  return output;
}
function different(left, right, key) {
  return (
    Object.hasOwn(left, key) !== Object.hasOwn(right, key) ||
    !serialize({ value: left[key] }).equals(serialize({ value: right[key] }))
  );
}
async function backup(input, id, backupId, session) {
  if (!backupId) return null;
  const found = await Revision.collection.findOne(
    {
      _id: objectId(backupId),
      database: input.database,
      collectionName: input.collection,
      documentId: id,
      expiresAt: { $gt: new Date() }
    },
    { ...RAW, session }
  );
  return found?.before || null;
}
async function diff(user, input) {
  need(user, "database.documents.read");
  const { col } = await target(user, input, false);
  const id = documents.decodeId(input.id);
  const left = await backup(input, input.id, input.left);
  const right = input.right ? await backup(input, input.id, input.right) : await col.findOne({ _id: id }, RAW);
  check(left && right, 404);
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(
    key => safe(key) && different(left, right, key)
  );
  const a = masked(left, keys),
    b = masked(right, keys);
  return {
    fields: keys.slice(0, 200).map(name => ({ name, left: a[name], right: b[name] })),
    truncated: keys.length > 200
  };
}
function apply(before, change, snapshot) {
  const { op, field, to } = change;
  if (!before) return { reason: "missing" };
  const after = { ...before };
  if (op === "rollback" || op === "restore") {
    if (!snapshot) return { reason: "expired" };
    if (op === "rollback") return { after: snapshot };
    for (const name of change.fields) {
      if (Object.hasOwn(snapshot, name)) after[name] = snapshot[name];
      else delete after[name];
    }
  } else {
    const present = Object.hasOwn(before, field);
    if (op === "add" && present) return { reason: "exists" };
    if (op !== "add" && !present) return { reason: "missing_field" };
    if (op === "rename") {
      if (Object.hasOwn(before, to)) return { reason: "exists" };
      after[to] = before[field];
      delete after[field];
    } else if (op === "unset") delete after[field];
    else after[field] = deserialize(Buffer.from(change.encoded, "base64"), RAW).value;
  }
  return hash(before) === hash(after) ? { reason: "same" } : { after };
}
function checkGrant(user, review) {
  need(user, "database.documents.read", "database.write");
  if (review) need(user, "database.governance.request");
}
async function preview(user, body) {
  check(body && typeof body.collection === "string");
  const change = operation(body);
  const review =
    ["rename", "unset", "restore", "rollback"].includes(change.op) ||
    documents.protectedCollection(String(body.collection));
  checkGrant(user, review);
  const { col, name, collection } = await target(user, body);
  const input = { database: name, collection };
  await Revision.init();
  let selected = body.items;
  let sourceId;
  if (change.op === "rollback") {
    const original = await jobs.get(body.sourceId);
    check(
      original.kind === KIND &&
        own(original, user) &&
        original.database === name &&
        original.collectionName === collection,
      403
    );
    check(["completed", "partial", "cancelled", "failed", "paused"].includes(original.status), 409);
    const revisions = new Map(original.payload.rows.map(row => [row.id, row.beforeHash]));
    selected = original.results
      .filter(row => row.state === "applied")
      .map(row => ({ id: row.id, exact: row.after, expected: revisions.get(row.id), backupId: row.backupId }));
    sourceId = String(original._id);
  }
  check(Array.isArray(selected) && selected.length > 0 && selected.length <= MAX_RECORDS);
  const seen = new Set(),
    rows = [];
  const keys = change.fields || [change.field, change.to].filter(Boolean);
  let previewBytes = 0;
  for (const selection of selected) {
    check(selection && typeof selection.id === "string" && selection.id.length <= 300);
    const _id = documents.decodeId(selection.id);
    const id = keyOf(_id);
    check(!seen.has(id) && id === selection.id);
    seen.add(id);
    const current = await col.findOne({ _id }, RAW);
    const row = { id };
    rows.push(row);
    if (!current) {
      row.reason = "missing";
      continue;
    }
    check(keyOf(deserialize(serialize(current))._id) === id, 409);
    if (serialize(current).length > 65536) {
      row.reason = "size";
      continue;
    }
    row.beforeHash = hash(current);
    if (change.op === "rollback" ? selection.exact !== row.beforeHash : selection.revision !== priorVersion(current)) {
      row.reason = "conflict";
      continue;
    }
    if (["restore", "rollback"].includes(change.op)) {
      objectId(selection.backupId);
      row.backupId = selection.backupId;
    }
    const snapshot = await backup(input, id, row.backupId);
    if (snapshot && change.op === "rollback" && hash(snapshot) !== selection.expected) {
      row.reason = "conflict";
      continue;
    }
    const { after, reason } = apply(current, change, snapshot);
    if (reason) {
      row.reason = reason;
      continue;
    }
    if (serialize(after).length > 65536) {
      row.reason = "size";
      continue;
    }
    const fields =
      change.op === "rollback"
        ? [...new Set([...Object.keys(current), ...Object.keys(after)])].filter(
            k => safe(k) && different(current, after, k)
          )
        : keys;
    check(fields.length > 0 && fields.length <= 20, 409);
    row.afterHash = hash(after);
    row.before = masked(current, fields);
    row.after = masked(after, fields);
    previewBytes += Buffer.byteLength(JSON.stringify(row));
    check(previewBytes <= 4 * 1024 * 1024, 413);
  }
  return jobs.create(user, {
    kind: KIND,
    ...input,
    total: rows.length,
    review,
    payload: { change, sourceId, eligible: rows.filter(row => !row.reason).length, rows }
  });
}
async function access(user, job, action) {
  need(user, "database.documents.read");
  const reviewer = permissions.can(user, "database.governance.approve");
  if (action === "read") check(own(job, user) || (job.review && reviewer), 403);
  else if (["approve", "reject", "reviewer"].includes(action)) check(reviewer && !own(job, user), 403);
  else {
    check(own(job, user), 403);
    checkGrant(user, job.review);
    if (job.review && action !== "cancel") need(user, "database.governance.execute");
  }
  await target(user, scope(job), !["read", "approve", "reject", "reviewer"].includes(action));
}
async function list(user, input) {
  need(user, "database.documents.read");
  const { name, collection } = await target(user, input, false);
  return {
    database: name,
    collectionName: collection,
    $or: [{ owner: user._id }, ...(permissions.can(user, "database.governance.approve") ? [{ review: true }] : [])]
  };
}
function describe(job, detail) {
  const { change, rows, sourceId } = job.payload;
  const result = {
    op: change.op,
    field: change.field,
    to: change.to,
    sourceId,
    eligible: job.payload.eligible
  };
  if (detail) {
    const outcomes = new Map(job.results.map(item => [item.id, item]));
    result.rows = rows.map(({ id, reason, before, after }) => ({
      id,
      before,
      after,
      state: outcomes.get(id)?.state || reason || (job.error === "forbidden" ? "forbidden" : "waiting")
    }));
  }
  return result;
}
async function step(job, session, user) {
  const { change, rows } = job.payload;
  const input = scope(job);
  const { col } = await target(user, input);
  const results = [];
  for (const item of rows.slice(job.processed, job.processed + CHUNK)) {
    const { id } = item;
    const result = { id, state: item.reason || "waiting" };
    results.push(result);
    if (item.reason) continue;
    const _id = documents.decodeId(id);
    const current = await col.findOne({ _id }, { ...RAW, session });
    if (!current || hash(current) !== item.beforeHash) {
      result.state = "conflict";
      continue;
    }
    const snapshot = await backup(input, id, item.backupId, session);
    const { after, reason } = apply(current, change, snapshot);
    if (reason || hash(after) !== item.afterHash) {
      result.state = reason || "conflict";
      continue;
    }
    const now = new Date(),
      backupId = new ObjectId();
    await Revision.collection.insertOne(
      {
        _id: backupId,
        database: job.database,
        collectionName: job.collectionName,
        documentId: id,
        operation: change.op === "restore" || change.op === "rollback" ? "restore" : "update",
        before: current,
        actor: job.owner,
        batchId: job._id,
        createdAt: now,
        updatedAt: now,
        expiresAt: new Date(+now + TTL)
      },
      { session }
    );
    const changed = await col.replaceOne({ _id }, after, { session });
    check(changed.matchedCount === 1, 409);
    await Audit.create(
      [
        {
          actor: job.owner,
          action: "database.document_batch",
          resource: "database",
          target: job.database + "." + job.collectionName,
          metadata: {
            jobId: String(job._id),
            backupId: String(backupId),
            documentId: id,
            beforeRevision: item.beforeHash,
            afterRevision: item.afterHash
          }
        }
      ],
      { session }
    );
    result.state = "applied";
    result.backupId = String(backupId);
    result.after = item.afterHash;
  }
  const applied = results.filter(row => row.state === "applied").length;
  return { processed: results.length, applied, skipped: results.length - applied, results };
}
jobs.register(KIND, {
  access,
  list,
  describe,
  step,
  beforeRun: async job =>
    check(
      job.payload.rows.some(row => !row.reason),
      409
    )
});
module.exports = { KIND, preview, diff, CHUNK };
