"use strict";
const { Client } = require("../../models/Mcp");
const { Event: zalo } = require("../../models/ZaloInbox");
const { Event: telegram } = require("../../models/TelegramBot");
const { Message: facebook } = require("../../models/Facebook");
const logger = require("../logger");
const { role, instanceId } = require("../runtimeIdentity");
const { day } = require("./common");
const { createHash } = require("node:crypto");

function createTelemetry(channel, model) {
  const messenger = channel === "facebook";
  const received = messenger ? "receivedAt" : "createdAt";
  // No high-cardinality metric dimensions, client-supplied IDs, query strings or payloads.
  // Bounded cooldown keys per incident and request category, never per supplied ID.
  const alerts = new Map();
  const counts = new Map();
  function alert(name, meta) {
    const now = Date.now();
    const key = [name, meta.action, meta.kind].join(".");
    if (alerts.get(key) > now) return;
    alerts.set(key, now + 300000);
    logger.error(channel + "." + name, { ...meta, instanceId, alert: true });
  }

  function completed({ requestId, waitId, kind, wakeReason }, httpStatus, durationMs, eventCount) {
    const action = waitId ? "wait" : "status";
    const key = action + "." + kind;
    const c = counts.get(key) ?? {
      http_401_total: 0,
      http_503_total: 0,
      wait_replaced_total: 0,
      rescan_recovered_total: 0,
      consecutive_503: 0,
      last401: 0,
      recoveries: []
    };
    counts.set(key, c);
    const now = Date.now();
    const tags = { action, kind };
    if (httpStatus === 401) {
      c.http_401_total++;
      if (c.last401 && now - c.last401 < 60000) alert("wait_repeated_401", tags);
      c.last401 = now;
    }
    c.consecutive_503 = httpStatus === 503 ? c.consecutive_503 + 1 : 0;
    if (httpStatus === 503) c.http_503_total++;
    if (c.consecutive_503 >= 3) alert("wait_consecutive_503", tags);
    if (httpStatus === 409) {
      c.wait_replaced_total++;
      alert("wait_replaced", tags);
    }
    if (httpStatus === 200 && wakeReason === "rescan" && eventCount) {
      c.rescan_recovered_total++;
      c.recoveries = [...c.recoveries.filter(at => at > now - 60000), now].slice(-3);
      if (c.recoveries.length === 3) alert("wait_rescan_recovered", tags);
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
  const fields = { group: channel + "Wait", private: channel + "PrivateWait", all: channel + "AllWait" };
  let after,
    next = 0,
    pending;
  async function sample(now) {
    const registrations = await Client.find({
      tool: messenger ? "facebook_messages_list" : channel + "_group_send",
      paused: { $ne: true },
      "grant.refreshUntil": { $gt: new Date(now) },
      [channel + "WaitRequests"]: { $gt: new Date(now - day) },
      ...(after && { _id: { $gt: after } })
    })
      .select(["_id", "generation", ...Object.values(fields), channel + "WatchUntil"])
      .sort({ _id: 1 })
      .limit(20)
      .maxTimeMS(1500)
      .lean();
    after = registrations.length === 20 ? registrations.at(-1)._id : undefined;
    for (const client of registrations) {
      const deadlines = client[channel + "WatchUntil"];
      if (!deadlines) continue;
      const active = Object.entries(fields).filter(([kind, field]) => client[field] && deadlines[kind] > now);
      const oldest = await model
        .findOne({
          client: client._id,
          generation: client.generation,
          ...(messenger ? { acknowledged: false, removed: { $ne: true } } : { revokedAt: null, acknowledgedAt: null }),
          expires: { $gt: new Date(now) },
          [received]: { $gt: new Date(now - 2 * day) }
        })
        .select(received + " -_id")
        .sort({ [received]: 1 })
        .maxTimeMS(1000)
        .lean();
      const metrics = {
        clientRef: createHash("sha256").update(client._id).digest("hex").slice(0, 16),
        wait_active: active.length,
        oldest_unacked_seconds: oldest ? Math.max(0, Math.floor((now - oldest[received]) / 1000)) : 0
      };
      logger.info(channel + ".inbox.health", { ...metrics, instanceId });
      if (!active.length && Math.max(...Object.values(deadlines)) < now - 45000) alert("wait_inactive", metrics);
      if (metrics.oldest_unacked_seconds >= 60) alert("oldest_unacked", metrics);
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
  ...createTelemetry("zalo", zalo),
  telegram: createTelemetry("telegram", telegram),
  facebook: createTelemetry("facebook", facebook)
};
