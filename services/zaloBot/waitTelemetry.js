"use strict";
const { Client } = require("../../models/Mcp");
const inbox = require("./inbox");
const facebook = require("../facebook/inboxWait");
const health = require("./inboxHealth");
const logger = require("../logger");
const { role, instanceId } = require("../runtimeIdentity");
const { day } = require("./common");

function createTelemetry(channel, mailbox) {
  const messenger = channel === "facebook";
  // Only authenticated registrations supply a server-derived reference.
  // Anonymous failures count towards totals, never a per-client incident.
  const counts = new Map();
  function completed({ requestId, waitId, kind, wakeReason, clientRef }, httpStatus, durationMs, eventCount) {
    const action = waitId ? "wait" : "status";
    const key = [action, kind, clientRef].join(".");
    const c = counts.get(key) ?? {
      http_401_total: 0,
      http_503_total: 0,
      wait_replaced_total: 0,
      rescan_recovered_total: 0,
      consecutive_503: 0,
      last401: 0,
      recoveries: [],
      diagnostics: new Map()
    };
    counts.delete(key);
    counts.set(key, c);
    if (counts.size > 1024) counts.delete(counts.keys().next().value);
    const now = Date.now();
    const tags = { action, kind, clientRef };
    function diagnostic(name) {
      if (!clientRef || c.diagnostics.get(name) > now) return;
      c.diagnostics.set(name, now + 300000);
      logger.info(channel + "." + name, { ...tags, instanceId });
    }
    if (httpStatus === 401) {
      c.http_401_total++;
      if (c.last401 && now - c.last401 < 60000) diagnostic("wait_repeated_401");
      c.last401 = now;
    }
    if (httpStatus === 200) c.last401 = 0;
    c.consecutive_503 = httpStatus === 503 ? c.consecutive_503 + 1 : 0;
    if (httpStatus === 503) c.http_503_total++;
    if (c.consecutive_503 >= 3) diagnostic("wait_consecutive_503");
    if (httpStatus === 409) {
      c.wait_replaced_total++;
      diagnostic("wait_replaced");
    }
    if (httpStatus === 200 && wakeReason === "rescan" && eventCount) {
      c.rescan_recovered_total++;
      c.recoveries = [...c.recoveries.filter(at => at > now - 60000), now].slice(-3);
      if (c.recoveries.length === 3) diagnostic("wait_rescan_recovered");
    }
    const failure = {
      401: "unauthorized",
      403: "forbidden",
      409: "wait_replaced",
      429: "quota",
      499: "disconnected",
      503: "unavailable"
    };
    logger.info(channel + ".inbox.completed", {
      ...tags,
      instanceId,
      requestId,
      waitId,
      wakeReason: failure[httpStatus] ?? wakeReason ?? action,
      durationMs,
      httpStatus,
      eventCount,
      http_401_total: c.http_401_total,
      http_503_total: c.http_503_total,
      consecutive_503: c.consecutive_503,
      wait_replaced_total: c.wait_replaced_total,
      rescan_recovered_total: c.rescan_recovered_total
    });
  }

  // Observe even when a client has stopped calling us. Stored deadlines bound
  // the lifetime of stale ownership IDs left behind by a crashed web process.
  const fields = messenger
    ? ["facebookChannel", "facebookAck", "facebookFeatures", "binding"]
    : [channel + ".botRef", channel + ".privatePolicy", channel + ".groups"];
  const watch = channel + "WatchUntil";
  let after,
    next = 0,
    pending;
  async function sample(now) {
    const registrations = await Client.find({
      tool: messenger ? "facebook_messages_list" : channel + "_group_send",
      paused: { $ne: true },
      $or: [
        { [channel + "WaitRequests"]: { $gt: new Date(now - day) }, [watch]: { $exists: true } },
        { "inboxIncident.pending": { $exists: true } }
      ],
      ...(after && { _id: { $gt: after } })
    })
      .select([
        "_id",
        "owner",
        "generation",
        "grant.refreshUntil",
        "inboxHeartbeat",
        "inboxIncident",
        channel + "Wait",
        channel + "PrivateWait",
        channel + "AllWait",
        watch,
        ...fields
      ])
      .sort({ _id: 1 })
      .limit(20)
      .maxTimeMS(1500)
      .lean();
    after = registrations.length === 20 ? registrations.at(-1)._id : undefined;
    for (const client of registrations) {
      try {
        const authorized = client.grant?.refreshUntil > now;
        const oldest = authorized ? await mailbox.oldestAckable(client) : null;
        await health.observe(client, channel, now, oldest);
      } catch {
        logger.warn(channel + ".inbox.sample_failed");
      }
    }
  }
  function monitor() {
    const now = Date.now();
    if (role() === "web" || pending || now < next) return;
    next = now + 30000;
    pending = sample(now)
      .catch(() => logger.warn(channel + ".inbox.sample_failed"))
      .finally(() => {
        pending = null;
      });
    return pending;
  }
  return { completed, monitor };
}
module.exports = {
  ...createTelemetry("zalo", inbox),
  telegram: createTelemetry("telegram", inbox.telegram),
  facebook: createTelemetry("facebook", facebook)
};
