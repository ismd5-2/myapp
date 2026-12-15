"use strict";
const crypto = require("node:crypto");
const Usage = require("../models/AdminAssistantUsage");
const AppError = require("./appError");
const profiles = require("./adminAssistantProfiles");
const provider = require("./adminAssistantProvider");
async function reserve(req, profile, tokens) {
  const now = new Date(),
    day = now.toISOString().slice(0, 10);
  const id = String(req.user._id) + ":" + profile.id + ":" + day;
  try {
    await Usage.updateOne(
      { _id: id },
      {
        $setOnInsert: {
          owner: req.user._id,
          profile: profile.id,
          day,
          requests: 0,
          failures: 0,
          inputTokens: 0,
          outputTokens: 0,
          chargedTokens: 0,
          reservedTokens: 0,
          durationMs: 0,
          estimatedUsd: 0,
          pricedRequests: 0,
          unknownUsage: 0,
          leases: {},
          expiresAt: new Date(Date.now() + 35 * 86400000)
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const current = await Usage.findById(id).select("leases").lean();
  for (const [key, lease] of Object.entries(current?.leases || {})) {
    if (lease.until >= Date.now()) continue;
    await Usage.updateOne(
      { _id: id, ["leases." + key + ".until"]: lease.until },
      {
        $unset: { ["leases." + key]: "" },
        $inc: { reservedTokens: -lease.tokens, chargedTokens: lease.tokens, failures: 1, unknownUsage: 1 }
      }
    );
  }
  const token = crypto.randomBytes(16).toString("hex");
  const conditions = [{ $lt: [{ $size: { $objectToArray: { $ifNull: ["$leases", {}] } } }, 2] }];
  if (profile.dailyRequests) conditions.push({ $lt: ["$requests", profile.dailyRequests] });
  if (profile.dailyTokens)
    conditions.push({ $lte: [{ $add: ["$chargedTokens", "$reservedTokens", tokens] }, profile.dailyTokens] });
  const row = await Usage.findOneAndUpdate(
    { _id: id, $expr: { $and: conditions } },
    {
      $inc: { requests: 1, reservedTokens: tokens },
      $set: { ["leases." + token]: { tokens, until: Date.now() + 10 * 60000 } }
    },
    { returnDocument: "after" }
  );
  if (!row) throw new AppError(429, "admin_ai.budget_exceeded");
  return { id, token, tokens, started: Date.now() };
}
async function finish(lease, profile, result, failed = false) {
  const known = result?.usage?.known === true;
  const input = known ? result.usage.inputTokens : 0,
    output = known ? result.usage.outputTokens : 0;
  const priced = known && Number.isFinite(profile.inputPrice) && Number.isFinite(profile.outputPrice);
  const saved = await Usage.updateOne(
    { _id: lease.id, ["leases." + lease.token + ".tokens"]: lease.tokens },
    {
      $unset: { ["leases." + lease.token]: "" },
      $inc: {
        reservedTokens: -lease.tokens,
        chargedTokens: known ? input + output : lease.tokens,
        inputTokens: input,
        outputTokens: output,
        failures: failed ? 1 : 0,
        durationMs: Date.now() - lease.started,
        unknownUsage: known ? 0 : 1,
        estimatedUsd: priced ? (input * profile.inputPrice + output * profile.outputPrice) / 1000000 : 0,
        pricedRequests: priced ? 1 : 0
      }
    }
  );
  if (saved.matchedCount) require("./realtime").emitLocalUser(lease.id.split(":")[0], "admin:assistant:usage", {});
}
async function run(req, profile, input, perform) {
  const tokens =
    Buffer.byteLength(JSON.stringify(provider.requestBody(profile, input))) +
    (input.maxTokens || profile.maxOutputTokens || 2200) +
    1024;
  const lease = await reserve(req, profile, tokens);
  let result;
  try {
    result = await perform();
    await finish(lease, profile, result);
    return result;
  } catch (error) {
    // If recording fails after generation, retain the lease for conservative recovery.
    if (!result) await finish(lease, profile, null, true);
    throw error;
  }
}
async function history(req) {
  profiles.assertAdmin(req);
  const rows = await Usage.find({
    owner: req.user._id,
    day: { $gte: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) }
  })
    .select("-leases -owner")
    .sort({ day: -1 })
    .limit(600)
    .lean();
  return {
    days: 30,
    rows,
    pricingUnit: "USD_per_million_tokens",
    budgetBasis: "provider_usage_or_reserved_upper_bound"
  };
}
module.exports = { reserve, finish, run, history };
