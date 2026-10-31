/**
 * Bounded cursor queries for new list consumers. Keep the caller's legacy
 * response shape unless it explicitly opts into API2 parameters.
 */
const AppError = require("./appError");
const validation = require("./validation");

function parse(query = {}, { defaultLimit = 20, maxLimit = 100 } = {}) {
  if (!query || typeof query !== "object" || Array.isArray(query)) throw new AppError(400, "errors.validation");
  const rawLimit = query.limit;
  if (
    rawLimit !== undefined &&
    (!["number", "string"].includes(typeof rawLimit) || !/^[1-9]\d*$/.test(String(rawLimit)))
  )
    throw new AppError(400, "errors.validation");
  const limit = rawLimit === undefined ? defaultLimit : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) throw new AppError(400, "errors.validation");

  if (query.before !== undefined && query.cursor !== undefined && query.before !== query.cursor)
    throw new AppError(400, "errors.validation");
  const before = query.before ?? query.cursor ?? null;
  if (before !== null) validation.objectId(before);

  return {
    limit,
    before,
    // Old clients only sending "before" continue receiving { items, next }.
    modern:
      query.limit !== undefined || query.cursor !== undefined || query.status !== undefined || query.sort !== undefined
  };
}

function result(rows, limit, map, modern = false) {
  const items = rows.slice(0, limit).map(map);
  const hasMore = rows.length > limit;
  const next = hasMore && items.length ? String(rows[limit - 1]._id) : null;
  return modern ? { items, next, nextCursor: next, hasMore } : { items, next };
}

// Only these stable indexed orderings can use the ObjectId cursor.
function order(query = {}, fallback = "newest") {
  const sort = query.sort === undefined ? fallback : query.sort;
  if (typeof sort !== "string" || !["newest", "oldest"].includes(sort)) throw new AppError(400, "errors.validation");
  return sort === "oldest" ? 1 : -1;
}

function fields(value, allowed, defaultFields) {
  if (value === undefined) return defaultFields;
  if (typeof value !== "string" || !value || value.length > 200) throw new AppError(400, "errors.validation");
  const items = value.split(",");
  if (!items.length || items.some(item => !allowed.includes(item)) || new Set(items).size !== items.length)
    throw new AppError(400, "errors.validation");
  return items.join(" ");
}

module.exports = { parse, result, order, fields };
