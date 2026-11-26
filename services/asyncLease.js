const crypto = require("node:crypto");

const owner = crypto.randomUUID();
const leaseMs = 120_000;

// Legacy work is only interrupted after a grace period, never merely because another node starts.
function expired(now = new Date()) {
  return {
    $or: [{ leaseUntil: { $lte: now } }, { leaseUntil: null, updatedAt: { $lte: new Date(now.getTime() - leaseMs) } }]
  };
}

function identity() {
  return { workerId: owner, runToken: crypto.randomUUID(), leaseUntil: new Date(Date.now() + leaseMs) };
}

function monitor(Model, item, { onLost = () => {} } = {}) {
  const controller = new AbortController();
  let pending = null;
  let closed = false;
  let validUntil = new Date(item.leaseUntil).getTime();
  const filter = () => ({
    _id: item._id,
    status: "running",
    workerId: item.workerId,
    runToken: item.runToken,
    leaseUntil: { $gt: new Date() }
  });
  function abort(reason = "async_lease_lost") {
    if (controller.signal.aborted) return;
    const error = Object.assign(new Error(reason), { code: reason });
    controller.abort(error);
    onLost(error);
  }
  function assert() {
    if (Date.now() >= validUntil) abort();
    if (controller.signal.aborted) throw controller.signal.reason;
  }
  async function renew() {
    if (closed || pending || controller.signal.aborted) return;
    if (Date.now() >= validUntil) {
      abort();
      return;
    }
    const nextUntil = new Date(Date.now() + leaseMs);
    const renewFields = { leaseUntil: nextUntil };
    if (Model.modelName === "SystemTask") renewFields.heartbeatAt = new Date();
    pending = Model.updateOne(filter(), { $set: renewFields })
      .then(result => {
        if (result.matchedCount !== 1) abort();
        else validUntil = nextUntil.getTime();
      })
      .catch(() => abort());
    try {
      await pending;
    } finally {
      pending = null;
    }
  }
  const timer = setInterval(renew, 20_000);
  timer.unref?.();
  return {
    filter,
    assert,
    abort,
    signal: controller.signal,
    async close() {
      closed = true;
      clearInterval(timer);
      await pending;
    }
  };
}

module.exports = { owner, leaseMs, expired, identity, monitor };
