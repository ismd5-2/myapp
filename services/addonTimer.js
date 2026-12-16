const Lock = require("../models/OperationLock");
const lease = require("./asyncLease");
const active = new Map();

// One immutable slot per timer, plus an execution lease, avoids both duplicate ticks and overlap.
async function run(key, seconds, handler, now = Date.now()) {
  if (
    require("./nodeLifecycle").isDraining() ||
    (await require("./operationLock").active()) ||
    (await require("./recoveryDispatch").held())
  )
    return false;
  const slot = Math.floor(now / (seconds * 1000));
  let item;
  try {
    item = await Lock.findOneAndUpdate(
      {
        _id: "addon-timer:" + key,
        lastSlot: { $lt: slot },
        $or: [{ status: "completed" }, { leaseUntil: { $lte: new Date() } }]
      },
      {
        $set: {
          status: "running",
          lastSlot: slot,
          ...lease.identity(),
          expiresAt: new Date(Date.now() + 86400000),
          kind: "addon-timer"
        }
      },
      { upsert: true, returnDocument: "after" }
    ).lean();
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
  const guard = lease.monitor(Lock, item);
  const work = (async () => {
    let deadline, onAbort;
    try {
      deadline = setTimeout(() => guard.abort("addon_timer_timeout"), 30000);
      deadline.unref?.();
      await Promise.race([
        Promise.resolve().then(() =>
          require("./backgroundWrites").run(writer =>
            handler({
              signal: AbortSignal.any([guard.signal, writer.signal]),
              assertLease: () => {
                guard.assert();
                writer.assertLease();
              },
              idempotencyKey: key + ":" + slot
            })
          )
        ),
        new Promise((_, reject) => {
          onAbort = () => reject(guard.signal.reason);
          guard.signal.addEventListener("abort", onAbort, { once: true });
          if (guard.signal.aborted) onAbort();
        })
      ]);
      guard.assert();
      return true;
    } finally {
      clearTimeout(deadline);
      guard.signal.removeEventListener("abort", onAbort);
      await guard.close();
      await Lock.updateOne(guard.filter(), { $set: { status: "completed", leaseUntil: null } });
    }
  })();
  active.set(work, guard);
  try {
    return await work;
  } finally {
    active.delete(work);
  }
}

async function stop() {
  for (const guard of active.values()) guard.abort("worker_shutdown");
  await Promise.allSettled([...active.keys()]);
}

module.exports = { run, stop, active: () => active.size };
