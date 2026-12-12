"use strict";
const config = require("./config");
const audit = require("./audit");
const AppError = require("./appError");
const Config = require("../models/Config");
const features = ["registration", "file-upload"];
function key(feature) {
  if (!features.includes(feature)) throw new AppError(400, "errors.validation");
  return "defense_emergency_" + feature.replace("-", "_");
}
function state(feature) {
  const saved = config.get(key(feature)) || {};
  const until = Number(saved.until) || 0;
  return { feature, revision: saved.revision || 0, until, active: until > Date.now() };
}
async function change(req) {
  const { feature } = req.params;
  const { minutes, revision } = req.body || {};
  if (
    !Number.isSafeInteger(minutes) ||
    minutes < 0 ||
    minutes > 1440 ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  )
    throw new AppError(400, "errors.validation");
  const until = minutes ? Date.now() + minutes * 60000 : 0;
  await audit.transaction(
    req,
    {
      action: minutes ? "security.emergency_pause" : "security.emergency_resume",
      resource: "security",
      target: feature,
      metadata: { until, revision, outcome: "succeeded" }
    },
    async ({ session, afterCommit }) => {
      try {
        const result = await Config.updateOne(
          { key: key(feature), "value.revision": revision || { $exists: false } },
          { $set: { value: { revision: revision + 1, until }, type: "object", public: false }, $inc: { revision: 1 } },
          { upsert: revision === 0, session }
        );
        if (!result.matchedCount && !result.upsertedCount) throw new AppError(409, "errors.conflict");
      } catch (error) {
        if (error.code === 11000) throw new AppError(409, "errors.conflict");
        throw error;
      }
      afterCommit(() => config.refresh());
    }
  );
  return state(feature);
}
function comparison(history, markers) {
  const samples = history.filter(s => Number.isFinite(s.errorRate) && s.requests > 0);
  function rate(rows) {
    const count = rows.reduce((n, s) => n + s.requests, 0);
    return count ? rows.reduce((n, s) => n + s.errorRate * s.requests, 0) / count : null;
  }
  return markers.map(marker => {
    const at = Date.parse(marker.at);
    const rows = samples.filter(s => Math.abs(Date.parse(s.at) - at) <= 300000);
    return {
      ...marker,
      before: rate(rows.filter(s => Date.parse(s.at) <= at)),
      after: rate(rows.filter(s => Date.parse(s.at) - 10000 >= at))
    };
  });
}
module.exports = { features, state, change, comparison };
