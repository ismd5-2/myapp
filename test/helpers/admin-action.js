"use strict";
// Give only a named synthetic, already enrolled session a recent proof. Real
// verification, expiry and revocation are exercised in admin-device-trust-mongo.
module.exports = async function approveFixture(token) {
  const { sessionId } = await require("../../services/auth").verifySession(token);
  const session = require("../../models/AuthSession");
  const result = await session.updateOne(
    { _id: sessionId, adminDevice: { $ne: null }, revokedAt: null },
    { $set: { adminActionAt: new Date() } }
  );
  require("node:assert/strict").equal(result.matchedCount, 1);
};
