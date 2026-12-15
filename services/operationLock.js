/** A shared lease survives database restoration because its collection is never exported or replaced. */
const crypto = require("crypto");
const Lock = require("../models/OperationLock");
const AppError = require("./appError");
async function active(key = "backup") {
  if (Lock.db.readyState !== 1) return null;
  return Lock.findOne({ _id: key, expiresAt: { $gt: new Date() } }).lean();
}
async function run(kind, work, { key = "backup", busyMessage = "" } = {}) {
  const owner = crypto.randomUUID();
  let validUntil = Date.now() + 120000;
  try {
    await Lock.findOneAndUpdate(
      { _id: key, expiresAt: { $lte: new Date() } },
      { $set: { owner, kind, expiresAt: new Date(validUntil) } },
      { upsert: true, returnDocument: "after" }
    );
  } catch (error) {
    if (error.code === 11000) {
      const busy = new AppError(409, busyMessage || (key === "storage" ? "storage.busy" : "admin.backup_busy"));
      busy.code = "operation_lock_busy";
      throw busy;
    }
    throw error;
  }
  let lost = false;
  let pending = null;
  const heartbeat = setInterval(() => {
    if (pending || lost) return;
    if (Date.now() >= validUntil) {
      lost = true;
      return;
    }
    const nextUntil = Date.now() + 120000;
    pending = Lock.updateOne(
      { _id: key, owner, expiresAt: { $gt: new Date() } },
      { $set: { expiresAt: new Date(nextUntil) } }
    )
      .then(result => {
        if (result.matchedCount !== 1) lost = true;
        else validUntil = nextUntil;
      })
      .catch(() => {
        lost = true;
      })
      .finally(() => {
        pending = null;
      });
  }, 10000);
  heartbeat.unref();
  const assert = () => {
    if (lost || Date.now() >= validUntil)
      throw new AppError(409, key === "storage" ? "storage.busy" : "admin.backup_busy");
  };
  try {
    assert();
    const result = await work({ assert });
    assert();
    return result;
  } finally {
    clearInterval(heartbeat);
    await pending;
    await Lock.deleteOne({ _id: key, owner });
  }
}
module.exports = { active, run };
