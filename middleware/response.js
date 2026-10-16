/**
 * Chuẩn hoá định dạng response JSON cho toàn bộ API:
 *   res.apiSuccess(data, code, messageKey, vars) -> { status: true,  code, message, data }
 *   res.apiError(code, messageKey, vars)         -> { status: false, code, message, data: null }
 * Message được dịch theo ngôn ngữ của request nếu khoá i18n tồn tại.
 */
const i18n = require("../services/i18n");
const navigation = require("../services/pageNavigation");

module.exports = (req, res, next) => {
  const localize = (message, vars = {}) => {
    if (!message) return "";
    return i18n.has(req.lang, message) ? req.t(message, vars) : String(message);
  };

  res.apiSuccess = (data = null, code = 200, message = "common.success", vars = {}) =>
    res.status(code).json({ status: true, code, message: localize(message, vars), data });

  res.apiError = (code = 500, error = "errors.internal", vars = {}) =>
    res.status(code).json({
      status: false,
      code,
      message: localize(error, vars),
      messageKey: i18n.has(req.lang, error) ? error : null,
      data: null
    });

  navigation.middleware(req, res, next);
};
