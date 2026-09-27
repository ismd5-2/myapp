const i18n = require("../services/i18n");

module.exports = (req, res, next) => {
  const localize = (message, vars = {}) => {
    if (!message) return "";
    return i18n.has(req.lang, message) ? req.t(message, vars) : String(message);
  };

  res.apiSuccess = (data = null, code = 200, message = "common.success", vars = {}) =>
    res.status(code).json({ status: true, code, message: localize(message, vars), data });

  res.apiError = (code = 500, error = "errors.internal", vars = {}) =>
    res.status(code).json({ status: false, code, message: localize(error, vars), data: null });

  next();
};
