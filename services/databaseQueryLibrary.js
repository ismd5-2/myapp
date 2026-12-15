"use strict";

const mongoose = require("mongoose");
const AppError = require("./appError");
const workbench = require("./databaseWorkbench");
const documents = require("./databaseDocuments");
const permissions = require("./permissionEngine");
const { sanitize } = require("./auditSanitizer");
const Template = require("../models/DatabaseQueryTemplate");
const Audit = require("../models/AuditLog");

const MAX_EXPORT = 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const HISTORY_MS = 30 * 86400000;
function check(ok, code = 400) {
  if (!ok)
    throw new AppError(
      code,
      code === 403 ? "errors.forbidden" : code === 404 ? "errors.not_found" : "errors.validation"
    );
}
function permit(user, grant = "database.query.read") {
  check(user?._id && permissions.can(user, grant), 403);
}
function title(name) {
  check(
    typeof name === "string" &&
      name.trim().length &&
      name.length <= 96 &&
      sanitize(name) === name &&
      !/[\x00-\x1f]/.test(name)
  );
  return name.trim();
}

// Never store free-form values, IDs, search strings, or the clock used for a previous run.
// A small list of non-personal status codes makes common operational templates reusable.
function shape(input) {
  workbench.settings(input);
  workbench.queryOptions(input);
  let index = 0;
  function scrub(node) {
    if (Array.isArray(node)) return node.map(scrub);
    if (node.join) return { join: node.join, conditions: node.conditions.map(scrub) };
    const { field, op, type, value } = node;
    if (!type) return { field, op };
    if (
      op === "exists" ||
      (type === "string" &&
        ["eq", "ne"].includes(op) &&
        /^(status|state|level|severity)$/i.test(field) &&
        /^(error|failed|warn|warning|info|ready|ok|pending|done|success)$/i.test(value))
    ) {
      return { field, op, type, value };
    }
    return { field, op, type, parameter: "p" + ++index };
  }
  const data = { conditions: scrub(input.conditions ?? []) };
  if (input.sort) data.sort = input.sort.map(({ field, direction }) => ({ field, direction }));
  else if (input.direction) data.sort = [{ field: "_id", direction: input.direction }];
  if (input.fields) data.fields = [...input.fields];
  return data;
}
function namespace(input) {
  return { database: input.database, collectionName: input.collection };
}
function visible(user, input) {
  return { ...namespace(input), $or: [{ owner: user._id }, { kind: "saved", shared: true }] };
}
function describe(row, user) {
  return {
    id: String(row._id),
    name: row.name,
    kind: row.kind,
    shared: row.shared,
    mine: String(row.owner) === String(user._id),
    favorite: row.favorites?.some(id => String(id) === String(user._id)) || false,
    updatedAt: row.updatedAt
  };
}
async function find(user, input, id) {
  check(typeof id === "string" && /^[a-f0-9]{24}$/.test(id));
  const row = await Template.findOne({ _id: id, ...visible(user, input) }).lean();
  check(row && (!row.expiresAt || row.expiresAt > new Date()), 404);
  return row;
}
async function validateRun(user, input) {
  permit(user);
  if (input.templateId !== undefined) {
    check(typeof input.database === "string" && typeof input.collection === "string");
    await find(user, input, input.templateId);
  }
}
async function list(user, input, connection = mongoose.connection) {
  permit(user);
  await documents.target(input, connection);
  const filter = visible(user, input);
  const history = input.kind === "history";
  if (history) Object.assign(filter, { kind: "history", owner: user._id, expiresAt: { $gt: new Date() } });
  else {
    filter.kind = "saved";
    if (input.kind === "favorites") filter.favorites = user._id;
    if (input.kind === "mine") filter.owner = user._id;
    if (input.kind === "shared") filter.shared = true;
  }
  if (input.before) {
    check(typeof input.before === "string" && /^[a-f0-9]{24}$/.test(input.before));
    filter._id = { $lt: new mongoose.Types.ObjectId(input.before) };
  }
  const rows = await Template.find(filter).sort({ _id: -1 }).limit(26).select("-shape").lean();
  return {
    items: rows.slice(0, 25).map(row => describe(row, user)),
    nextCursor: rows.length > 25 ? String(rows[24]._id) : null
  };
}
async function open(user, input, connection = mongoose.connection) {
  permit(user);
  await documents.target(input, connection);
  const row = await find(user, input, input.id);
  return { ...describe(row, user), query: row.shape };
}
async function remember(user, input) {
  permit(user);
  const data = shape(input);
  await Template.create({
    owner: user._id,
    ...namespace(input),
    kind: "history",
    shape: data,
    expiresAt: new Date(Date.now() + HISTORY_MS)
  });
}
async function change(req, action, connection = mongoose.connection) {
  const { user, body } = req;
  permit(user);
  check(["save", "rename", "copy", "favorite", "delete", "share"].includes(action));
  await documents.target(body, connection);
  const previous = action === "save" ? null : await find(user, body, body.id);
  const owner = previous && String(previous.owner) === String(user._id);
  const shared = body.shared === true;
  if (["share", "rename", "delete"].includes(action)) check(owner, 403);
  if (previous?.kind === "history") check(["copy", "delete"].includes(action));
  if ((action === "save" && shared) || (action === "share" && shared) || (action === "rename" && previous.shared))
    permit(user, "database.query.share");
  const session = await connection.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      let row;
      if (action === "save" || action === "copy") {
        [row] = await Template.create(
          [
            {
              owner: user._id,
              ...namespace(body),
              kind: "saved",
              name: title(body.name),
              shape: previous ? previous.shape : shape(body),
              shared: action === "save" && shared
            }
          ],
          { session }
        );
      } else {
        const filter = { _id: previous._id, ...visible(user, body), updatedAt: previous.updatedAt };
        if (action === "delete") row = await Template.findOneAndDelete(filter, { session });
        else {
          let update;
          if (action === "rename") update = { $set: { name: title(body.name) } };
          else if (action === "share") {
            check(typeof body.shared === "boolean");
            update = { $set: { shared } };
          } else {
            check(typeof body.favorite === "boolean");
            update = { [body.favorite ? "$addToSet" : "$pull"]: { favorites: user._id } };
          }
          row = await Template.findOneAndUpdate(filter, update, { session, returnDocument: "after" });
        }
        if (!row) throw new AppError(409, "errors.conflict");
      }
      await Audit.create(
        [
          {
            actor: user._id,
            requestId: req.id,
            action: "database.query_" + action,
            resource: "database",
            target: body.database + "." + body.collection,
            metadata: { templateId: String(row._id), shared: row.shared }
          }
        ],
        { session }
      );
      result = describe(row, user);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
async function queryScope(body, connection) {
  const settings = workbench.settings(body);
  const options = workbench.queryOptions(body);
  const byId = documents.idFilter(body.q);
  const match = Object.keys(byId).length ? { $and: [settings.match, byId] } : settings.match;
  const target = await documents.target(settings, connection);
  return { ...target, match, options };
}
async function exportSmall(req, connection = mongoose.connection, signal) {
  const { body, user } = req;
  permit(user, "database.export");
  await validateRun(user, body);
  const { col, name, collection, match, options } = await queryScope(body, connection);
  const masked = workbench.maskedProjection(options);
  const items = [];
  let bytes = 2;
  for await (const doc of workbench.queryCursor(col, match, { ...masked.options, limit: MAX_EXPORT, signal })) {
    masked.clean(doc);
    const row = documents.mask(doc);
    bytes += Buffer.byteLength(JSON.stringify(row)) + Number(items.length > 0);
    if (items.length >= MAX_EXPORT || bytes > MAX_BYTES) throw new AppError(413, "database_library.too_large");
    items.push(row);
  }
  await Audit.create({
    actor: user._id,
    requestId: req.id,
    action: "database.query_export",
    resource: "database",
    target: name + "." + collection,
    metadata: { rows: items.length, bytes, masked: true }
  });
  return { items, bytes };
}
module.exports = { list, open, change, validateRun, remember, shape, queryScope, exportSmall };
