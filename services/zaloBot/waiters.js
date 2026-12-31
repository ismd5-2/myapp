"use strict";
const { randomUUID } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const cluster = require("../realtimeCluster");

// Only an opaque, one-use wake-up address crosses processes. MongoDB is the
// authority for both ownership of the wait and the messages available to it.
function createWaiters(channel) {
  const field = channel + "Wait",
    requests = field + "Requests";
  const active = new Map();
  function receive({ id, replaced }) {
    const wake = active.get(id);
    if (!wake) return false;
    wake(replaced ? "replaced" : "message");
    return true;
  }
  function notify(id, replaced = false) {
    if (!id || receive({ id, replaced })) return;
    void cluster.publish(channel + "-inbox-wake", { id, replaced }).catch(() => {});
  }
  function close() {
    for (const wake of active.values()) wake("drain");
  }

  async function claim(client, id, field, signal, kind, deadline) {
    // Long polls have a separate sliding window so idle waits never spend
    // the tool budget needed to list, reply and acknowledge.
    const bucket = field ? requests : channel + "StatusRequests";
    const recent = {
      $filter: {
        input: { $ifNull: ["$" + bucket, []] },
        as: "at",
        cond: { $gt: ["$$at", { $subtract: ["$$NOW", 60000] }] }
      }
    };
    const update = { [bucket]: { $concatArrays: [recent, ["$$NOW"]] } };
    if (field) {
      update[field] = id;
      update[channel + "WatchUntil." + kind] = new Date(deadline + 1000);
      update.inboxHeartbeat = "$$REMOVE";
    }
    return Client.findOneAndUpdate(
      {
        _id: client._id,
        generation: client.generation,
        "grant.accessHash": client.grant.accessHash,
        "grant.accessUntil": { $gt: new Date() },
        paused: { $ne: true },
        $expr: { $lt: [{ $size: recent }, 30] }
      },
      [{ $set: update }],
      { returnDocument: "before", updatePipeline: true, timestamps: false, signal }
    )
      .select(field ? "_id " + field : "_id")
      .lean();
  }

  async function wait(client, deadline, signal, scan, kind = "group", waitId) {
    const field =
      kind === "all" ? channel + "AllWait" : kind === "private" ? channel + "PrivateWait" : channel + "Wait";
    if (signal.aborted) return { reason: "closed" };
    const id = waitId ?? randomUUID();
    let timer, previous, page, reason, released;
    let pending = Promise.withResolvers();
    const wake = reason => pending.resolve(reason);
    const abort = () => {
      clearTimeout(timer);
      active.delete(id);
      wake("closed");
    };
    // Subscribe BEFORE claiming and scanning. A commit during either operation
    // is visible in the scan or leaves a pending wake-up.
    active.set(id, wake);
    signal.addEventListener("abort", abort, { once: true });
    try {
      previous = await claim(client, id, field, signal, kind, deadline);
      if (!previous) return { reason: "quota" };
      notify(previous[field], true);
      if (signal.aborted) return { reason: "closed" };
      while (!signal.aborted) {
        const last = Date.now() >= deadline;
        page = await scan();
        if (last || page.events.length || page.reason || signal.aborted) break;
        // Recover a lost cross-node notification without opening another HTTP
        // request. A wake during the read is already queued in pending.
        const remaining = deadline - Date.now();
        if (remaining <= 0) continue;
        timer = setTimeout(() => wake("rescan"), Math.min(5000, remaining));
        reason = await pending.promise;
        clearTimeout(timer);
        if (reason !== "message" && reason !== "rescan") break;
        pending = Promise.withResolvers();
      }
    } finally {
      clearTimeout(timer);
      active.delete(id);
      signal.removeEventListener("abort", abort);
      if (previous) {
        // A stale connection must neither deliver a result nor clear its successor.
        const result = await Client.updateOne(
          { _id: client._id, [field]: id },
          { $unset: { [field]: 1 } },
          { timestamps: false }
        );
        released = result.matchedCount === 1;
      }
    }
    if (!released) return { reason: "replaced" };
    if (reason === "drain") return { reason };
    return { page, wakeReason: page.reason || (page.events.length ? reason || "backlog" : "timeout") };
  }
  return {
    wait,
    notify,
    receive,
    close,
    reserveStatus: (client, signal) => claim(client, null, null, signal),
    heartbeat: (client, signal) =>
      Client.updateOne(
        {
          _id: client._id,
          generation: client.generation,
          paused: { $ne: true },
          "grant.accessHash": client.grant.accessHash,
          "grant.accessUntil": { $gt: new Date() },
          [requests]: { $gt: new Date(Date.now() - 300000) }
        },
        { $currentDate: { inboxHeartbeat: true } },
        { timestamps: false, signal }
      )
  };
}
module.exports = {
  ...createWaiters("zalo"),
  telegram: createWaiters("telegram"),
  facebook: createWaiters("facebook")
};
