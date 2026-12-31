"use strict";
const { createHash, randomUUID } = require("node:crypto");
const { Client } = require("../../models/Mcp");
const logger = require("../logger");
const alerts = require("../systemAlerts");
const { instanceId } = require("../runtimeIdentity");

function channelFor(tool) {
  if (tool === "facebook_messages_list") return "facebook";
  if (tool === "zalo_group_send") return "zalo";
  if (tool === "telegram_group_send") return "telegram";
}

function evaluate(client, channel, now, oldest) {
  const deadlines = client[channel + "WatchUntil"] || {};
  const fields = { group: "Wait", private: "PrivateWait", all: "AllWait" };
  const active = Object.entries(fields).filter(([kind, field]) => client[channel + field] && deadlines[kind] > now);
  const deadline = Math.max(0, ...Object.values(deadlines));
  const heartbeat = client.inboxHeartbeat?.getTime() || 0;
  const processing = heartbeat > now - 75000 && now < deadline + 300000;
  const idle = Math.max(0, Math.floor((now - Math.max(deadline, heartbeat)) / 1000));
  const age = oldest ? Math.max(0, Math.floor((now - oldest) / 1000)) : 0;
  const metrics = {
    clientRef: createHash("sha256").update(client._id).digest("hex").slice(0, 16),
    wait_active: active.length,
    processing,
    idle_seconds: idle,
    oldest_unacked_seconds: age
  };
  if (!client.grant || client.grant.refreshUntil <= now) return { metrics, critical: "oauth_revoked" };
  if (age >= 300) return { metrics, critical: "oldest_unacked" };
  if (idle >= 300) return { metrics, critical: "wait_inactive" };
  if (!processing && age >= 180) return { metrics, warning: "oldest_unacked" };
  if (idle >= 120) return { metrics, warning: "wait_inactive" };
  return { metrics };
}

async function deliver(client, state) {
  const recovered = state.level === "recovered";
  const sent = await alerts.notifyInbox(state.pending, recovered);
  await Client.updateOne(
    { _id: client._id, "inboxIncident.version": state.version, "inboxIncident.pending": { $exists: true } },
    recovered
      ? { $unset: { inboxIncident: 1 } }
      : { $set: { "inboxIncident.sent": sent }, $unset: { "inboxIncident.pending": 1 } },
    { timestamps: false }
  );
}

// One episode per registration, even when the same stalled listener has a backlog.
// Compare the observed claim and heartbeat so a late sampler cannot undo a reconnect.
async function observe(client, channel, now, oldest) {
  const { metrics, critical, warning } = evaluate(client, channel, now, oldest);
  logger.info(channel + ".inbox.health", { ...metrics, instanceId });
  const previous = client.inboxIncident;
  if (previous?.pending) return deliver(client, previous);
  const level = critical ? "critical" : warning ? "warning" : "recovered";
  if (oldest === undefined && !critical) return;
  if (level === "recovered" && metrics.oldest_unacked_seconds >= 180) return;
  if (!previous && level === "recovered") return;
  if (previous?.level === level || (previous?.level === "critical" && warning)) return;
  const reason = critical || warning || previous.reason;
  const episode = previous?.episode || randomUUID();
  const message = channel + "." + reason;
  const entry = { ...metrics, instanceId, inboxEpisode: episode, message, time: new Date(now).toISOString() };
  const recovered = level === "recovered";
  const pending = critical || (recovered && previous.sent);
  const state = { version: randomUUID(), episode, level, reason, ...(pending && { pending: entry }) };
  const watch = channel + "WatchUntil";
  const won = await Client.updateOne(
    {
      _id: client._id,
      generation: client.generation,
      paused: { $ne: true },
      [watch]: client[watch] ?? null,
      inboxHeartbeat: client.inboxHeartbeat ?? null,
      "grant.refreshUntil": client.grant?.refreshUntil ?? null,
      "inboxIncident.version": previous?.version ?? null
    },
    recovered && !pending ? { $unset: { inboxIncident: 1 } } : { $set: { inboxIncident: state } },
    { timestamps: false }
  );
  if (!won.matchedCount) return;
  if (critical) logger.error(message, { ...entry, alert: true });
  else if (warning) logger.warn(message, entry);
  else logger.info(channel + ".inbox.recovered", { ...metrics, instanceId, inboxEpisode: episode, reason });
  if (pending) await deliver(client, state);
}

async function revoked(id, generation, channel) {
  const client = await Client.findOne({
    _id: id,
    generation,
    paused: { $ne: true },
    grant: { $exists: false },
    [channel + "WaitRequests"]: { $gt: new Date(Date.now() - 86400000) }
  })
    .select(["generation", channel + "WatchUntil", "inboxHeartbeat", "inboxIncident"])
    .lean();
  if (client) await observe(client, channel, Date.now(), null);
}
module.exports = { channelFor, evaluate, observe, revoked };
