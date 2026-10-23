"use strict";
/** UI3: owner-scoped Docker history cursor. Legacy callers still receive their original arrays. */
const mongoose = require("mongoose");
const AppError = require("./appError");
const validation = require("./validation");

module.exports = async (Model, req) => {
  if (req.query?.limit === undefined && req.query?.cursor === undefined)
    return Model.find({ owner: req.user._id }).sort({ createdAt: -1 }).limit(30).lean();

  const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: null });
  if (!limit) throw new AppError(400, "errors.validation");
  const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
  const filter = { owner: req.user._id };
  if (cursor) filter._id = { $lt: new mongoose.Types.ObjectId(cursor) };
  const records = await Model.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const items = records.slice(0, limit);
  return {
    items,
    nextCursor: records.length > limit ? String(items.at(-1)._id) : null
  };
};
