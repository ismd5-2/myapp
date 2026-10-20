"use strict";

const Lease = require("../models/AndroidAutomationLease");
const AppError = require("./appError");

// Private, non-serializable proof that the trusted server-side runner owns the device lease.
// Never accept a token or proof from request JSON, query params, or client headers.
const dispatchProof = Symbol("androidAutomationDispatchProof");

function attach(req, { deviceId, session, token }) {
  if (
    !req ||
    typeof req !== "object" ||
    typeof deviceId !== "string" ||
    typeof session !== "string" ||
    typeof token !== "string"
  ) {
    throw new AppError(403, "errors.forbidden");
  }
  Object.defineProperty(req, dispatchProof, {
    value: Object.freeze({ deviceId, session, token }),
    enumerable: false,
    configurable: false,
    writable: false
  });
  return req;
}

async function assertDispatchAllowed(req, deviceId, session) {
  const lease = await Lease.findOne({
    _id: deviceId,
    expiresAt: { $gt: new Date() }
  })
    .select("token session")
    .lean();
  if (!lease) return;
  const proof = req?.[dispatchProof];
  if (
    !proof ||
    proof.deviceId !== deviceId ||
    proof.session !== session ||
    proof.token !== lease.token ||
    proof.session !== lease.session
  ) {
    throw new AppError(409, "android_agent.locked");
  }
}

module.exports = { attach, assertDispatchAllowed };
