const i18n = require("./i18n");

const publicKey = "errors.internal";
const adminFallback = "errors.admin_request_failed";
const infrastructureErrors = {
  MongoServerSelectionError: "errors.admin_database_unavailable",
  MongooseServerSelectionError: "errors.admin_database_unavailable",
  MongoNetworkError: "errors.admin_database_unavailable",
  TimeoutError: "errors.timeout",
  ConnectTimeoutError: "errors.timeout"
};

function serverErrorKey(error, key) {
  if (error.expose === false) return adminFallback;
  if (key !== publicKey) return key;
  return Object.hasOwn(infrastructureErrors, error.name) ? infrastructureErrors[error.name] : adminFallback;
}

function describe(req, res, status, key, vars = {}, diagnosticCode) {
  const admin = res.locals?.adminErrorDetails === true;
  const detailed = admin && (status >= 500 || diagnosticCode);
  if (status >= 500) {
    if (!admin) {
      return { key: publicKey, message: req.t(publicKey), details: {} };
    }
    const knownKey = key !== publicKey && typeof key === "string" && i18n.has(req.lang, key);
    if (!knownKey || (Object.keys(vars || {}).length && key !== "update_management.action_error")) key = adminFallback;
  }
  const localized = i18n.has(req.lang, key);
  const details = {};
  const requestId = req.id || req.requestId;
  if (detailed && typeof requestId === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(requestId)) {
    details.requestId = requestId;
  }
  if (detailed && typeof diagnosticCode === "string" && /^[A-Z][A-Z0-9_]{1,95}$/.test(diagnosticCode)) {
    details.errorCode = diagnosticCode;
  }
  return { key: localized ? key : null, message: localized ? req.t(key, vars) : String(key || ""), details };
}

module.exports = { describe, serverErrorKey };
