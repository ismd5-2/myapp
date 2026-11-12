const CronRun = require("../models/CronRun");
const config = require("./config");
function limit(key, fallback, min, max) {
  const value = Number(config.get(key, fallback));
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
}
function settings() {
  return {
    days: limit("cron_history_days", 90, 1, 3650),
    count: limit("cron_history_count", 200, 1, 1000),
    bytes: limit("cron_history_bytes", 10 * 1024 * 1024, 1024 * 1024, 100 * 1024 * 1024)
  };
}
function staleIds(rows, policy, now = new Date()) {
  let count = 0;
  let bytes = 0;
  const stale = [];
  const before = now.getTime() - policy.days * 86400000;
  for (const row of rows) {
    const size = Math.max(0, Number(row.bytes) || 0);
    if (new Date(row.finishedAt).getTime() < before || count >= policy.count || bytes + size > policy.bytes) {
      stale.push(row._id);
      if (stale.length === 500) break;
    } else {
      count++;
      bytes += size;
    }
  }
  return stale;
}
async function prune(job) {
  const policy = settings();
  const rows = await CronRun.aggregate([
    { $match: { job, status: { $ne: "running" }, finishedAt: { $ne: null } } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $limit: policy.count + 500 },
    { $project: { finishedAt: 1, bytes: { $strLenBytes: { $ifNull: ["$response", ""] } } } }
  ]).option({ maxTimeMS: 5000 });
  const ids = staleIds(rows, policy);
  if (ids.length) await CronRun.deleteMany({ _id: { $in: ids }, status: { $ne: "running" } });
}
module.exports = { settings, staleIds, prune };
