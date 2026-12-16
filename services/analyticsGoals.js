"use strict";
const Session = require("../models/Session");
const tracking = require("./analyticsToggle");
const consent = require("./cookieConsent");
const { getCookie } = require("../middleware/analyticsIds");

// Called only by a successful server-side operation. Never accept a client event as proof.
async function registered(req) {
  if (!req?.headers || !tracking.enabled() || !consent.analyticsAllowed(req)) return false;
  const visitorId = getCookie(req, "visitor_id"),
    sessionId = getCookie(req, "session_id");
  if (!visitorId || !sessionId) return false;
  const registeredAt = new Date();
  for (const ms of [0, 100, 500]) {
    if (ms) await new Promise(resolve => setTimeout(resolve, ms));
    if (!tracking.enabled()) return false;
    const result = await Session.updateOne({ visitorId, sessionId }, { $min: { registeredAt } });
    if (result.matchedCount) {
      require("./analyticsReport").invalidate();
      require("./realtime").emitLocalPermission("analytics.read", "analytics:changed", {});
      return true;
    }
  }
  return false;
}
module.exports = { registered };
