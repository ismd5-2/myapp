/** A shared lease survives database restoration because its collection is never exported or replaced. */
const crypto = require("crypto");
const Lock = require("../models/OperationLock");
const AppError = require("./appError");
async function active(key = "backup") {
  if (Lock.db.readyState !== 1) return null;
  return Lock.findOne({ _id: key, expiresAt: { $gt: new Date() } }).lean();
}
async function run(kind, work, { key = "backup" } = {}) {
  const owner = crypto.randomUUID();
  try {
    await Lock.findOneAndUpdate(
      { _id: key, expiresAt: { $lte: new Date() } },
      { $set: { owner, kind, expiresAt: new Date(Date.now() + 120000) } },
      { upsert: true, new: true }
    );
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, key === "storage" ? "storage.busy" : "admin.backup_busy");
    throw error;
  }
  let lost = false;
  const heartbeat = setInterval(async () => {
    try {
      const result = await Lock.updateOne({ _id: key, owner }, { $set: { expiresAt: new Date(Date.now() + 120000) } });
      if (result.matchedCount !== 1) lost = true;
    } catch {
      lost = true;
    }
  }, 10000);
  heartbeat.unref();
  const assert = () => {
    if (lost) throw new AppError(409, key === "storage" ? "storage.busy" : "admin.backup_busy");
  };
  try {
    return await work({ assert });
  } finally {
    clearInterval(heartbeat);
    await Lock.deleteOne({ _id: key, owner });
  }
}
module.exports = { active, run };
