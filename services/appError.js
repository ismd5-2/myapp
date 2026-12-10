/**
 * Lỗi nghiệp vụ có kèm HTTP status + khoá i18n, để errorHandler dịch và trả về đúng dạng.
 */
class AppError extends Error {
  constructor(statusCode = 500, i18nKey = "errors.internal", vars = {}, options = {}) {
    super(i18nKey);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.i18nKey = i18nKey;
    this.vars = vars || {};
    this.expose = options.expose !== false;
    if (options.diagnosticCode) this.diagnosticCode = options.diagnosticCode;
    if (options.cause) this.cause = options.cause;
  }
}

module.exports = AppError;
