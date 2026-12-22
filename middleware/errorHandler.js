/**
 * Bộ xử lý lỗi cuối cùng của Express (phải đăng ký sau tất cả route).
 *   - Chuẩn hoá status code và khoá i18n cho mọi loại lỗi (AppError, lỗi Mongoose, lỗi lạ).
 *   - Request tới /api/* nhận JSON; request trang nhận HTML 404/500 đã render.
 *   - Lỗi 5xx được ghi log kèm cờ alert để gửi cảnh báo cho quản trị viên.
 */
const { renderPage, commonData } = require("../services/view");
const logger = require("../services/logger");
const errorPages = require("../services/errorPages");
const requestFailure = require("../services/requestFailure");

function isApiRequest(req) {
  return req.path === "/api" || req.path.startsWith("/api/");
}
module.exports = async (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const log = req.log || logger;
  let statusCode = error.statusCode || error.status || 500;
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) statusCode = 500;

  let key = error.i18nKey;
  let vars = error.vars || {};
  if (error.type === "entity.too.large" || error.name === "PayloadTooLargeError") {
    statusCode = 413;
    key = "errors.payload_too_large";
  }
  if (error.type === "entity.parse.failed") {
    statusCode = 400;
    key = "errors.validation";
  }
  if (!key && ["ValidationError", "CastError"].includes(error.name)) {
    statusCode = 400;
    key = error.name === "ValidationError" ? "errors.validation" : "errors.invalid_id";
  }
  if (!key && error.code === 11000) {
    statusCode = 409;
    key = "errors.duplicate_data";
    vars = { fields: Object.keys(error.keyPattern || {}).join(", ") };
  }
  if (!key) key = statusCode === 404 ? "errors.page_not_found" : "errors.internal";
  let diagnosticCode = error.diagnosticCode;
  if (statusCode >= 500) {
    const failure = requestFailure.classify(error, key);
    if (failure.key !== key || error.expose === false) vars = {};
    key = failure.key;
    diagnosticCode = failure.diagnosticCode;
  }
  if (statusCode >= 500) log.error("request.failed", { error, statusCode, key, diagnosticCode, alert: true });
  else if (statusCode !== 404 && statusCode !== 429) log.warn("request.rejected", { statusCode, key });

  if (key === "update_management.action_error") {
    vars = { ...vars };
    for (const name of ["step", "reason"])
      if (String(vars[name]).startsWith("update_management.")) vars[name] = req.t(vars[name]);
  }
  if (isApiRequest(req)) return res.apiError(statusCode, key, vars, diagnosticCode);
  const failure = requestFailure.describe(req, res, statusCode, key, vars, diagnosticCode);

  // EP2: six independently designed Metronic pages; retain legacy HTTP fallback for the other codes.
  const pageName = [400, 401, 403, 404, 429, 500].includes(statusCode) ? `error/${statusCode}` : "error/http";
  const known = [400, 401, 403, 405, 408, 409, 410, 413, 415, 422, 429, 500, 501, 502, 503, 504];
  const errorKey = known.includes(statusCode) ? String(statusCode) : statusCode >= 500 ? "server" : "client";
  try {
    const data = commonData(
      req,
      {
        title: req.t(statusCode === 404 ? "pages.error_404_title" : `http_error.${errorKey}.title`),
        errorKey,
        statusCode,
        adminFailure: statusCode >= 500 && res.locals?.adminErrorDetails === true ? failure : null,
        error: statusCode === 500 && process.env.NODE_ENV !== "production" ? error : null
      },
      statusCode === 404 ? "error/404" : "error/500"
    );
    if ([400, 401, 403, 404, 429, 500].includes(statusCode)) data.custom = await errorPages.runtime(statusCode);
    const customHtml =
      !data.adminFailure &&
      errorPages.fullDocument(
        statusCode,
        data.custom,
        req.language || req.lang || "vi",
        undefined,
        req.id || req.requestId || ""
      );
    if (customHtml) res.set("Content-Security-Policy", require("../services/documentHtml").csp);
    const html = customHtml || (await renderPage(pageName, data));
    // Error documents should not be cached or mistaken for successful AJAX fragments.
    return res.set("Cache-Control", "private, no-store").status(statusCode).type("html").send(html);
  } catch (renderError) {
    log.error("request.error_page_render_failed", { error: renderError });
    return res
      .type("text/plain")
      .status(statusCode)
      .send(
        statusCode >= 500
          ? failure.message
          : req.t(statusCode === 404 ? "pages.error_404_title" : `http_error.${errorKey}.title`)
      );
  }
};
