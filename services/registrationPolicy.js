"use strict";
const config = require("./config");
const AppError = require("./appError");
const CONSENT_VERSION = "2026-11-19";

function enabled() {
  return (
    config.get("registration_enabled", true) !== false && !require("./defenseEmergency").state("registration").active
  );
}
function assertEnabled() {
  if (!enabled()) throw new AppError(403, "auth.registration_disabled");
}
function assertAllowed(accepted) {
  assertEnabled();
  if (accepted !== true) throw new AppError(400, "auth.registration_consent_required");
}
function receipt(source = "password") {
  return { acceptedAt: new Date(), version: CONSENT_VERSION, source };
}
module.exports = { enabled, assertEnabled, assertAllowed, receipt, CONSENT_VERSION };
