/**
 * Quy ước đầu vào cho API mới: không âm thầm biến query sai định dạng thành giá trị mặc định.
 * Chỉ áp dụng từng endpoint sau khi đã kiểm tra tương thích với client hiện tại.
 */
const AppError = require("./appError");

function positiveInteger(value, fallback, max) {
  if (value === undefined) return fallback;
  if (
    !["string", "number"].includes(typeof value) ||
    !/^[1-9]\d*$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) > max
  )
    throw new AppError(400, "errors.validation");
  return Number(value);
}

function pageLimit(query = {}, { defaultPage = 1, defaultLimit = 25, maxPage = 100000, maxLimit = 100 } = {}) {
  return {
    page: positiveInteger(query.page, defaultPage, maxPage),
    limit: positiveInteger(query.limit, defaultLimit, maxLimit)
  };
}

module.exports = { pageLimit };
