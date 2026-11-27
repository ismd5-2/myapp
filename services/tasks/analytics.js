"use strict";
const SystemTask = require("../../models/SystemTask");
const AppError = require("../appError");
const { pageLimit } = require("./pagination");
const MAX_RANGE_DAYS = 90;
function validateRange({ from, to } = {}) {
  const parse = value => {
    if (value == null || value === "") return null;
    if (typeof value !== "string" || value.length > 40 || !Number.isFinite(Date.parse(value)))
      throw new AppError(400, "errors.validation");
    return new Date(value);
  };
  const parsedEnd = parse(to);
  const end = parsedEnd || new Date();
  const parsedStart = parse(from);
  const start = parsedStart || new Date(end.getTime() - 7 * 86400000);
  if (start > end || end - start > MAX_RANGE_DAYS * 86400000) throw new AppError(400, "errors.validation");
  return { start, end };
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}
async function summarize({ from, to, filter = {}, sampleLimit = 10000 } = {}) {
  const { start, end } = validateRange({ from, to });
  const match = { createdAt: { $gte: start, $lte: end }, ...filter };
  const [groups, durations, total] = await Promise.all([
    SystemTask.aggregate([
      { $match: match },
      {
        $group: {
          _id: {
            category: {
              $cond: [
                {
                  $and: [{ $eq: ["$kind", "backup_import"] }, { $in: [{ $ifNull: ["$category", ""] }, ["", "other"]] }]
                },
                "backup",
                { $ifNull: ["$category", "legacy"] }
              ]
            },
            status: "$status"
          },
          count: { $sum: 1 }
        }
      }
    ]).allowDiskUse(false),
    SystemTask.find({ ...match, finishedAt: { $ne: null }, startedAt: { $ne: null } })
      .select("startedAt finishedAt parentTaskId attempt")
      .sort({ finishedAt: -1 })
      .limit(Math.min(10000, Math.max(1, Number(sampleLimit) || 10000)))
      .lean(),
    SystemTask.countDocuments(match)
  ]);
  const counts = {};
  for (const row of groups) {
    const category = row._id.category || "legacy";
    counts[category] ||= {};
    counts[category][row._id.status || "unknown"] = row.count;
  }
  const samples = durations
    .map(row => Math.max(0, new Date(row.finishedAt).getTime() - new Date(row.startedAt).getTime()))
    .sort((a, b) => a - b);
  const roots = await SystemTask.countDocuments({ ...match, parentTaskId: null });
  const children = Math.max(0, total - roots);
  const attempts = durations.reduce((sum, row) => sum + Math.max(1, Number(row.attempt) || 1), 0);
  return {
    from: start.toISOString(),
    to: end.toISOString(),
    total,
    roots,
    children,
    durationSampleCount: samples.length,
    durationMs: {
      p50: percentile(samples, 0.5),
      p95: percentile(samples, 0.95),
      max: samples.length ? samples[samples.length - 1] : null
    },
    attemptCount: attempts,
    countsByCategoryAndStatus: counts,
    methodology:
      "P50/P95 use bounded finished-task sample (max 10,000); roots are parentTaskId:null; counts are scoped by task creation time; attemptCount is sum over sampled finished tasks only."
  };
}
module.exports = { summarize, validateRange, percentile, pageLimit, MAX_RANGE_DAYS };
