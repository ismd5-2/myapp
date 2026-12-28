"use strict";
const { randomUUID } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const cluster = require("../realtimeCluster");

// Only an opaque, one-use wake-up address crosses processes. MongoDB is the
// authority for both ownership of the wait and the messages available to it.
const { forChannels } = require("./channels");
module.exports = forChannels(({ channel }) => {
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

  async function claim(client, id, field) {
    // Long polls have a separate sliding window so idle waits never spend
    // the tool budget needed to list, reply and acknowledge.
    const recent = {
      $filter: {
        input: { $ifNull: ["$" + requests, []] },
        as: "at",
        cond: { $gt: ["$$at", { $subtract: ["$$NOW", 60000] }] }
      }
    };
    return Client.findOneAndUpdate(
      {
        _id: client._id,
        generation: client.generation,
        "grant.accessHash": client.grant.accessHash,
        "grant.accessUntil": { $gt: new Date() },
        paused: { $ne: true },
        $expr: { $lt: [{ $size: recent }, 30] }
      },
      [{ $set: { [field]: id, [requests]: { $concatArrays: [recent, ["$$NOW"]] } } }],
      { returnDocument: "before", updatePipeline: true, timestamps: false }
    )
      .select("_id " + field)
      .lean();
  }

  async function wait(client, deadline, signal, scan, personal = false) {
    const field = personal && channel === "zalo" ? "zaloPrivateWait" : channel + "Wait";
    if (signal.aborted) return { reason: "closed" };
    const id = randomUUID();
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
      previous = await claim(client, id, field);
      if (!previous) return { reason: "quota" };
      notify(previous[field], true);
      if (signal.aborted) return { reason: "closed" };
      timer = setTimeout(() => wake("timeout"), Math.max(0, deadline - Date.now()));
      while (!signal.aborted) {
        page = await scan();
        if (page.events.length || page.reason || signal.aborted) break;
        reason = Date.now() >= deadline ? "timeout" : await pending.promise;
        if (reason === "timeout") {
          // Recover even if a process restarted or Redis dropped the hint.
          page = await scan();
          break;
        }
        if (reason !== "message") break;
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
    return reason === "drain" ? { reason } : { page };
  }
  return { wait, notify, receive, close };
});
