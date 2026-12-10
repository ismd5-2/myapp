/**
 * Chuẩn hoá định dạng response JSON cho toàn bộ API:
 *   res.apiSuccess(data, code, messageKey, vars) -> { status: true,  code, message, data }
 *   res.apiError(code, messageKey, vars)         -> { status: false, code, message, data: null }
 * Message được dịch theo ngôn ngữ của request nếu khoá i18n tồn tại.
 */
const i18n = require("../services/i18n");
const navigation = require("../services/pageNavigation");
const frontendI18n = require("../services/frontendI18n");
const requestFailure = require("../services/requestFailure");

module.exports = (req, res, next) => {
  const send = res.send;
  if (typeof send === "function")
    res.send = function (body) {
      const type = res.get("Content-Type") || "";
      if (typeof body === "string" && !/json|javascript/i.test(type))
        body = frontendI18n.finalize(body, req, { partial: res.get("X-App-Page-Mode") === "fragment" });
      return send.call(this, body);
    };
  const localize = (message, vars = {}) => {
    if (!message) return "";
    return i18n.has(req.lang, message) ? req.t(message, vars) : String(message);
  };

  res.apiSuccess = (data = null, code = 200, message = "common.success", vars = {}) =>
    res.status(code).json({ status: true, code, message: localize(message, vars), data });

  res.apiError = (code = 500, error = "errors.internal", vars = {}, diagnosticCode) => {
    const failure = requestFailure.describe(req, res, code, error, vars, diagnosticCode);
    return res.status(code).json({
      status: false,
      code,
      message: failure.message,
      messageKey: failure.key,
      data: null,
      ...failure.details
    });
  };

  navigation.middleware(req, res, next);
};
