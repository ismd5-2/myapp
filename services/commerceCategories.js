"use strict";
const mongoose = require("mongoose");
const Category = require("../models/CommerceCategory");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const AppError = require("./appError");
const pagination = require("./apiPagination");
const active = { _trash: { $exists: false } };
function id(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError(400, "errors.validation");
  return new mongoose.Types.ObjectId(value);
}
function input(value) {
  if (
    !value ||
    typeof value.slug !== "string" ||
    !/^[a-z0-9][a-z0-9_-]{1,59}$/.test(value.slug) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.trim().length > 160 ||
    typeof value.description !== "string" ||
    value.description.trim().length > 500
  )
    throw new AppError(400, "errors.validation");
  return { slug: value.slug, name: value.name.trim(), description: value.description.trim() };
}
const view = row => ({
  id: String(row._id),
  slug: row.slug,
  name: row.name,
  description: row.description,
  revision: row.revision
});
async function list(req, admin = false) {
  if (admin && !permissions.can(req.user, "commerce.read")) throw new AppError(403, "errors.forbidden");
  const { limit, before } = pagination.parse(req.query || {}, { defaultLimit: 100, maxLimit: 100 });
  const rows = await Category.find({ ...active, ...(before ? { _id: { $gt: id(before) } } : {}) })
    .sort({ _id: 1 })
    .limit(limit + 1)
    .lean();
  return pagination.result(rows, limit, view, true);
}
function changed() {
  require("./realtime").emitLocalPermission("commerce.read", "admin:commerce-changed", {});
}
async function save(req, categoryId, value) {
  if (!permissions.can(req.user, "commerce.write")) throw new AppError(403, "errors.forbidden");
  const data = input(value);
  const _id = categoryId ? id(categoryId) : new mongoose.Types.ObjectId();
  if (categoryId && (!Number.isSafeInteger(value.revision) || value.revision < 1))
    throw new AppError(400, "errors.validation");
  await Category.init();
  try {
    return await audit.transaction(
      req,
      { action: "shop.category_saved", resource: "commerce", target: String(_id) },
      async ({ session, afterCommit }) => {
        const row = categoryId
          ? await Category.findOneAndUpdate(
              { _id, revision: value.revision, ...active },
              { $set: data, $inc: { revision: 1 } },
              { session, returnDocument: "after", runValidators: true }
            ).lean()
          : (await Category.create([{ _id, ...data }], { session }))[0];
        if (!row) throw new AppError(409, "shop.stale");
        afterCommit(changed);
        return view(row);
      }
    );
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "shop.duplicate_slug");
    throw error;
  }
}
async function discard(req, categoryId, revision) {
  if (!permissions.can(req.user, "commerce.write") || !permissions.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
  if (!Number.isSafeInteger(revision) || revision < 1) throw new AppError(400, "errors.validation");
  const _id = id(categoryId);
  return audit.transaction(
    req,
    { action: "shop.category_archived", resource: "commerce", target: categoryId },
    options => require("./trash").discard("core.product-categories", { _id, revision }, req, false, options)
  );
}
async function fence(category, session) {
  if (category == null) return;
  if (!session?.inTransaction()) throw new AppError(409, "errors.validation");
  const result = await Category.updateOne(
    { _id: category, ...active },
    { $inc: { assignmentRevision: 1 } },
    { session }
  );
  if (result.matchedCount !== 1) throw new AppError(409, "shop.category_missing");
}
module.exports = { list, save, discard, fence, input };
