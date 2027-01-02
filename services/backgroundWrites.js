/** Register business work before checking the backup gate, including work that ignores cancellation. */
const crypto = require("node:crypto");
const Lock = require("../models/OperationLock");
const AppError = require("./appError");
const lease = require("./asyncLease");

let localActive = 0;
async function run(work) {
  localActive++;
  try {
    return await runRegistered(work);
  } finally {
    localActive--;
  }
}
async function runRegistered(work) {
  const item = await Lock.create({
    _id: "background-writer:" + crypto.randomUUID(),
    kind: "background-writer",
    status: "running",
    ...lease.identity()
  });
  const guard = lease.monitor(Lock, item);
  try {
    // Register first: the backup either observes this writer or the writer observes its lock.
    if (await require("./operationLock").active()) throw new AppError(409, "admin.backup_busy");
    guard.assert();
    const result = await work({ signal: guard.signal, assertLease: guard.assert });
    guard.assert();
    return result;
  } finally {
    await guard.close();
    await Lock.deleteOne({ _id: item._id, runToken: item.runToken });
  }
}

async function drain({ timeoutMs = 30000, assertLease = () => {}, excludeJob = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    assertLease();
    const busy = await Lock.exists({ kind: "background-writer", status: "running" });
    const jobs = require("../models/CoreJob");
    if (
      excludeJob &&
      !(await jobs.exists({
        _id: excludeJob.id,
        status: "running",
        runToken: excludeJob.runToken,
        leaseUntil: { $gt: new Date() }
      }))
    )
      throw new AppError(409, "admin.backup_busy");
    const job = await jobs.exists({ status: "running", ...(excludeJob ? { _id: { $ne: excludeJob.id } } : {}) });
    const timer = await Lock.exists({ kind: "addon-timer", status: "running" });
    if (!busy && !job && !timer) return;
    if (Date.now() >= deadline) throw new AppError(409, "admin.backup_busy");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

// A client disconnect does not end a financial transaction. Retain the
// shared registration through driver retries, commit or abort.
async function transaction(session, work, options) {
  return run(guard =>
    session.withTransaction(async () => {
      guard.assertLease();
      const result = await work(session);
      guard.assertLease();
      return result;
    }, options)
  );
}

module.exports = { run, transaction, drain, active: () => localActive };
