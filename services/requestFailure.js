const i18n = require("./i18n");

const publicKey = "errors.internal";
const adminFallback = "errors.admin_request_failed";
const statusKeys = {
  502: "request_failure.gateway",
  503: "request_failure.unavailable",
  504: "request_failure.gateway_timeout"
};
// Only fixed messages without interpolation can cross the admin boundary.
const publicCauses = new Map([
  ["maintenance.message", "request_failure.maintenance"],
  ["addons.timeout", "request_failure.addon_timeout"],
  ["addons.busy", "request_failure.addon_busy"]
]);
const byName = new Map([
  ["MongoServerSelectionError", "errors.admin_database_unavailable"],
  ["MongooseServerSelectionError", "errors.admin_database_unavailable"],
  ["MongoNetworkError", "errors.admin_database_unavailable"],
  ["MongoNetworkTimeoutError", "request_failure.timeout"],
  ["TimeoutError", "request_failure.timeout"],
  ["ConnectTimeoutError", "request_failure.timeout"],
  ["TypeError", "request_failure.type"],
  ["ReferenceError", "request_failure.reference"]
]);
const byCode = new Map([
  ["ENOTFOUND", "dns"],
  ["EAI_AGAIN", "dns"],
  ["ECONNREFUSED", "refused"],
  ["ECONNRESET", "reset"],
  ["ETIMEDOUT", "timeout"],
  ["UND_ERR_CONNECT_TIMEOUT", "timeout"],
  ["UND_ERR_HEADERS_TIMEOUT", "timeout"],
  ["UND_ERR_BODY_TIMEOUT", "timeout"],
  ["CERT_HAS_EXPIRED", "tls"],
  ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "tls"],
  ["ENOSPC", "disk"],
  ["EDQUOT", "disk"],
  ["EACCES", "access"],
  ["EPERM", "access"],
  ["ENOENT", "missing"],
  ["EROFS", "readonly"]
]);

function classify(error, key) {
  if (error.expose === false) return { key: adminFallback };
  if (key !== publicKey && key !== "errors.external_service") return { key, diagnosticCode: error.diagnosticCode };
  // fetch wraps transport failures in TypeError. Prefer a known cause over the wrapper.
  let named;
  for (let cause = error, depth = 0; cause && depth < 4; cause = cause.cause, depth++) {
    if (cause.expose === false) return { key: adminFallback };
    if (byCode.has(cause.code))
      return { key: "request_failure." + byCode.get(cause.code), diagnosticCode: error.diagnosticCode || cause.code };
    if (byName.has(cause.name)) named = byName.get(cause.name);
  }
  return { key: named || adminFallback, diagnosticCode: error.diagnosticCode };
}

function describe(req, res, status, key, vars = {}, diagnosticCode) {
  const admin = res.locals?.adminErrorDetails === true;
  const detailed = admin && (status >= 500 || diagnosticCode);
  if (status >= 500) {
    const safe = publicCauses.get(key);
    if (!admin) {
      const fallback = safe || statusKeys[status] || publicKey;
      return { key: fallback, message: req.t(fallback), details: {} };
    }
    if (safe) {
      key = safe;
      vars = {};
    }
    const knownKey = key !== publicKey && typeof key === "string" && i18n.has(req.lang, key);
    if (!knownKey || (Object.keys(vars || {}).length && key !== "update_management.action_error")) key = adminFallback;
    if (key === adminFallback) {
      key = statusKeys[status] || adminFallback;
      vars = {};
    }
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

module.exports = { describe, classify };
