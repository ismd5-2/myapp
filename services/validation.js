/**
 * Bộ kiểm tra dữ liệu đầu vào dùng chung: chuỗi, số nguyên, ObjectId, enum
 * và escape regex (chống ReDoS/injection khi tìm kiếm).
 */
const mongoose = require("mongoose");
const AppError = require("./appError");

function text(value, { min = 0, max = 1000, trim = true } = {}) {
  if (typeof value !== "string") return null;
  const result = trim ? value.trim() : value;
  if (result.length < min || result.length > require("./adminEditorPolicy").cap(max)) return null;
  return result;
}

function integer(value, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER, fallback = null } = {}) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

function objectId(value) {
  if (!mongoose.isObjectIdOrHexString(value)) throw new AppError(400, "errors.invalid_id");
  return value;
}

function traceId(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{32}$/i.test(value) || /^0{32}$/.test(value))
    throw new AppError(400, "errors.validation");
  return value.toLowerCase();
}

function enumValue(value, allowed) {
  return allowed.includes(value) ? value : null;
}

function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = { text, integer, objectId, traceId, enumValue, escapeRegex };
