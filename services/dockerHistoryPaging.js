"use strict";
/** UI3: owner-scoped Docker history cursor. Legacy callers still receive their original arrays. */
const mongoose = require("mongoose");
const AppError = require("./appError");
const validation = require("./validation");
const presentation = require("./tablePresentation");

module.exports = async (Model, req, searchFields = []) => {
  const query = req.query || {};
  if (["limit", "cursor", "page", "q"].every(field => query[field] === undefined))
    return Model.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();

  const limit = validation.integer(query.limit, { min: 1, max: 100, fallback: null });
  if (!limit) throw new AppError(400, "errors.validation");
  const cursor = query.cursor ? validation.objectId(query.cursor) : null;
  const filter = { owner: req.user._id };
  if (cursor) filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  const pattern = presentation.pattern(query.q);
  if (pattern) filter.$or = searchFields.map(field => ({ [field]: pattern }));
  return presentation.mongoPage(Model, filter, query, { limit });
};
