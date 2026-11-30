"use strict";
const Model = require("../models/BrowserStorageDiagnostic");
const AppError = require("./appError");
const FIELDS = [
  "schemaVersion",
  "localKeys",
  "sessionKeys",
  "approxLocalBytes",
  "originUsageBytes",
  "originQuotaBytes",
  "indexedDatabases",
  "cacheCount",
  "serviceWorkers"
];
function normalize(input) {
  if (
    input?.optIn !== true ||
    typeof input.purpose !== "string" ||
    input.purpose.trim().length < 5 ||
    input.purpose.length > 240 ||
    !Number.isInteger(input.ttlMinutes) ||
    input.ttlMinutes < 5 ||
    input.ttlMinutes > 60
  )
    throw new AppError(400, "errors.validation");
  const metadata = {};
  if (!input.metadata || Object.keys(input.metadata).some(key => !FIELDS.includes(key)))
    throw new AppError(400, "errors.validation");
  for (const [key, value] of Object.entries(input.metadata)) {
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new AppError(400, "errors.validation");
    metadata[key] = value;
  }
  return {
    label: String(input.label || "").slice(0, 80),
    purpose: input.purpose.trim(),
    metadata,
    expiresAt: new Date(Date.now() + input.ttlMinutes * 60000)
  };
}
async function share(req, input) {
  const data = normalize(input);
  // The server derives the origin. A client cannot claim another site's storage.
  const origin = new URL(process.env.APP_URL || req.protocol + "://" + req.get("host")).origin;
  await Model.init();
  let result;
  for (let slot = 0; slot < 20; slot++) {
    await Model.deleteOne({ owner: req.user._id, slot, expiresAt: { $lte: new Date() } });
    try {
      result = await Model.create({ ...data, owner: req.user._id, origin, slot });
      break;
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  if (!result) throw new AppError(429, "errors.too_many_requests");
  await require("./audit").record(req, {
    action: "operations.browser.diagnostic.opt_in",
    resource: "browser-storage",
    target: String(result._id),
    metadata: { expiresAt: data.expiresAt }
  });
  return {
    id: String(result._id),
    origin,
    purpose: data.purpose,
    expiresAt: result.expiresAt,
    metadata: data.metadata
  };
}
async function list(req) {
  const input = req.query || {};
  const filter = { owner: req.user._id, expiresAt: { $gt: new Date() } };
  const meta = { metadataOnly: true, remoteControl: false };
  if (!["limit", "page", "cursor", "q"].some(key => input[key] !== undefined)) {
    const items = await Model.find(filter).select("-owner -__v").sort({ _id: -1 }).limit(20).lean().maxTimeMS(1500);
    return { items, ...meta };
  }
  const { limit, before } = require("./apiPagination").parse(input);
  const tablePresentation = require("./tablePresentation");
  const match = tablePresentation.pattern(input.q);
  if (match) filter.$or = ["label", "purpose", "origin"].map(field => ({ [field]: match }));
  if (before) filter._id = { $lt: before };
  return {
    ...(await tablePresentation.mongoPage(Model, filter, input, { limit, select: "-owner -__v", maxTimeMS: 1500 })),
    ...meta
  };
}
async function revoke(req, id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new AppError(400, "errors.validation");
  await Model.deleteOne({ _id: id, owner: req.user._id });
  return { revoked: true };
}
module.exports = { normalize, share, list, revoke, FIELDS };
