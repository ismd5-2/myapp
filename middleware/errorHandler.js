const { renderPageFull, renderPage } = require("../services/view");
const logger = require("../services/logger");

function isApiRequest(req) { return req.path === "/api" || req.path.startsWith("/api/"); }
function isAjaxPage(req) { return req.get("X-Requested-Page") === "ajax"; }

module.exports = async (error, req, res, next) => {
  const log = req.log || logger;
  log.error("request.failed", { error });

  let statusCode = error.statusCode || error.status || 500;
  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) statusCode = 500;

  let key = error.i18nKey;
  let vars = error.vars || {};
  if (!key && error.name === "ValidationError") key = "errors.validation";
  if (!key && error.name === "CastError") key = "errors.invalid_id";
  if (!key && error.code === 11000) {
    statusCode = 409;
    key = "errors.duplicate_data";
    vars = { fields: Object.keys(error.keyPattern || {}).join(", ") };
  }
  if (!key) key = statusCode === 404 ? "errors.page_not_found" : "errors.internal";

  if (isApiRequest(req)) return res.apiError(statusCode, key, vars);

  const pageName = statusCode === 404 ? "404" : "500";
  try {
    const data = {
      title: req.t(statusCode === 404 ? "pages.error_404_title" : "pages.error_500_title"),
      statusCode,
      user: req.user || null,
      configs: globalThis.configs || {},
      error: statusCode === 500 && process.env.NODE_ENV !== "production" ? error : null,
      lang: req.lang,
      t: req.t,
      csrfToken: req.csrfToken ? req.csrfToken() : ""
    };
    const html = isAjaxPage(req) ? await renderPage(pageName, data) : await renderPageFull(pageName, data);
    return res.status(statusCode).send(html);
  } catch (renderError) {
    log.error("request.error_page_render_failed", { error: renderError });
    return res.status(statusCode).send(req.t(statusCode === 404 ? "pages.error_404_title" : "pages.error_500_title"));
  }
};
