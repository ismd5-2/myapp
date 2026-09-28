/**
 * Sinh lỗi 404 chuẩn hoá cho route không khớp.
 */
const AppError = require("../services/appError");
module.exports = (req, res, next) => next(new AppError(404, "errors.page_not_found"));
