"use strict";
const { randomUUID } = require("node:crypto");
const Journey = require("../models/JourneyState");
const Incident = require("../models/Incident");
const incidents = require("./incidents");
const probe = require("./journeyProbe");
const AppError = require("./appError");
const INTERVAL_MS = 5 * 60000;
const SCOPE = "user-journey";
const active = new Set();

function notify() {
  require("./realtime").emitLocalPermission?.("api.read", "api-monitor:journey", {});
  require("./realtimeCluster")
    .publish("emit-permission", { grant: "api.read", event: "api-monitor:journey", data: {} })
    .catch(() => {});
}
function view(row) {
  return {
    mode: probe.mode(),
    minutes: INTERVAL_MS / 60000,
    enabled: row?.enabled === true,
    revision: row?.revision || 0,
    running: row?.until > Date.now(),
    pendingCleanup: Boolean(row?.pending),
    history: (row?.history || []).map(({ nodeId, ...entry }) => entry)
  };
}
async function snapshot() {
  return view(await Journey.findById(probe.mode()).lean());
}
async function ensure(mode) {
  await Journey.updateOne({ _id: mode }, { $setOnInsert: { enabled: false, revision: 0 } }, { upsert: true });
}
async function schedule(input) {
  if (
    typeof input?.enabled !== "boolean" ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    input.mode !== probe.mode()
  )
    throw new AppError(400, "errors.validation");
  await ensure(input.mode);
  const row = await Journey.findOneAndUpdate(
    { _id: input.mode, revision: input.revision },
    { $set: { enabled: input.enabled }, $inc: { revision: 1 } },
    { returnDocument: "after" }
  ).lean();
  if (!row) throw new AppError(409, "api_monitor_ui.journey_changed");
  notify();
  return view(row);
}

// Stable scope across app replicas. Do not reopen acknowledged or trashed
// incidents, or close an incident changed by an operator during the run.
async function reconcile(mode, result, started) {
  const host = "journey-" + mode;
  const selector = { module: SCOPE, host };
  if (!result.failed) {
    const open = await Incident.find({
      ...selector,
      status: "open",
      _trash: { $exists: false },
      lastSeenAt: { $lte: started }
    })
      .select("_id lastSeenAt")
      .lean();
    for (const item of open)
      await incidents.setStatus(item._id, "resolved", null, { expectedStatus: "open", lastSeenAt: item.lastSeenAt });
    return;
  }
  for (const { name, code } of result.steps) {
    if (!code) continue;
    const payload = {
      ...selector,
      level: "warn",
      message: "journey." + name + "." + code,
      path: "journey/" + name,
      statusCode: code.startsWith("HTTP_") ? Number(code.slice(5)) : undefined,
      error: { code },
      step: name
    };
    const observed = await Incident.findOne({ fingerprint: incidents.fingerprint(payload) })
      .select("_id fingerprint status lastSeenAt resolvedAt episode _trash")
      .lean();
    if (observed?._trash || observed?.lastSeenAt > started || observed?.resolvedAt > started) continue;
    await incidents.capture(payload, { observed });
  }
}

async function run(port, scheduled = false) {
  const mode = probe.mode(),
    started = new Date(),
    lease = randomUUID(),
    slot = Math.floor(started.getTime() / INTERVAL_MS);
  if (!scheduled) await ensure(mode);
  const key = { _id: mode, lease };
  const row = await Journey.findOneAndUpdate(
    {
      _id: mode,
      until: { $not: { $gt: started } },
      ...(scheduled ? { enabled: true, slot: { $ne: slot } } : {})
    },
    { $set: { lease, until: new Date(started.getTime() + 90000), slot } },
    { returnDocument: "after" }
  ).lean();
  if (!row) {
    if (scheduled) return;
    throw new AppError(409, "api_monitor_ui.journey_busy");
  }
  const abort = new AbortController();
  active.add(abort);
  try {
    const result = await probe.probe({
      port,
      signal: abort.signal,
      pending: row.pending,
      mark: async pending => {
        const change = await Journey.updateOne(key, { $set: { pending } });
        if (change.matchedCount !== 1) throw new Error("lease_lost");
      }
    });
    if (abort.signal.aborted) return;
    const current = await Journey.findOne({ ...key, until: { $gt: new Date() } })
      .select("_id")
      .lean();
    if (!current) throw new AppError(409, "api_monitor_ui.journey_changed");
    const { coreVersion, releaseSha } = require("./releaseSmoke").release();
    const report = {
      ...result,
      coreVersion,
      releaseSha,
      nodeId: require("./runtimeIdentity").nodeId(),
      started,
      finished: new Date(),
      scheduled,
      recovered: !result.failed && Boolean(row.history?.[0]?.failed)
    };
    try {
      await reconcile(mode, result, started);
    } catch {
      report.incidentSyncFailed = true;
      require("./logger").warn("journey.incident_sync_failed");
    }
    const saved = await Journey.findOneAndUpdate(
      key,
      {
        $push: { history: { $each: [report], $position: 0, $slice: 20 } },
        $unset: { lease: 1, until: 1 }
      },
      { returnDocument: "after" }
    ).lean();
    if (!saved) throw new AppError(409, "api_monitor_ui.journey_changed");
    notify();
    return view(saved);
  } finally {
    active.delete(abort);
    await Journey.updateOne(key, { $unset: { lease: 1, until: 1 } });
  }
}
function stop() {
  for (const job of active) job.abort();
}
module.exports = { snapshot, run, schedule, stop };
