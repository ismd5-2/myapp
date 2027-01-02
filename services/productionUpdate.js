"use strict";

const fs = require("node:fs");
const path = require("node:path");
const cluster = require("./realtimeCluster");

// The controller renews this marker every 20s under the exclusive deployment lock.
// This mount survives a container switch and is shared with the Fleet peers.
const marker = ".managed-production-update";
const staleMs = 90000;
let updating = false;
let stop;
let notify;
let expiresAt = 0;

function active() {
  const remaining = expiresAt - Date.now();
  return updating && remaining > 0 && remaining <= staleMs + 5000;
}

// Early notices are short, scoped leases. The host marker takes over for the
// actual switch, including rollback. GitHub cannot turn off the host marker.
function signal(run, active, at = Date.now()) {
  if (!notify || !run) return;
  const { sha, runId, attempt, correlation } = run;
  const event = { sha, runId, attempt, correlation, active, at };
  if (!notify(event)) return;
  void cluster.publish("production-gate", event).catch(() => {});
}

function observe(snapshot) {
  if (!notify || snapshot?.error || snapshot?.transportError || !Array.isArray(snapshot?.runs)) return;
  const at = snapshot.historyObservedAt * 1000;
  if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 45000) return;
  for (const run of snapshot.runs) {
    if (run.repositoryId !== snapshot.repositoryId || run.repository !== snapshot.repository) continue;
    const phase = run.host?.phase;
    if (run.status === "completed" || phase === "deployment_failed") {
      signal(run, false, at);
    } else if (["queued", "in_progress"].includes(run.status) && (!phase || phase === "checking_host")) {
      signal(run, true, at);
    }
  }
}

function start(io, directory = path.join(__dirname, "..", "locales/runtime")) {
  if (stop) return;
  const file = path.join(directory, marker);
  let lastRenewal = 0,
    watcher,
    checking = false,
    again = false;

  function publish(value) {
    if (value === updating) return;
    updating = value;
    io?.to("production-viewers").emit("release:update", updating);
  }

  let early, expiry;
  const settled = new Map();
  // The next NFS read can stall. Expire the last confirmed lease independently.
  function reconcile() {
    if (stop !== close) return;
    clearTimeout(expiry);
    const now = Date.now();
    const age = now - lastRenewal;
    const host = lastRenewal > 0 && age >= -5000 && age < staleMs;
    if (early && (host || now - early.at >= staleMs)) {
      if (host) settled.set(early.key, now);
      early = null;
    }
    for (const [key, time] of settled) {
      if (now - time > 2 * staleMs) settled.delete(key);
    }
    if (!host) lastRenewal = 0;
    const renewed = host ? lastRenewal : early?.at;
    expiresAt = renewed ? renewed + staleMs : 0;
    if (expiresAt > now) {
      expiry = setTimeout(reconcile, Math.ceil(expiresAt - now));
      expiry.unref();
    }
    publish(expiresAt > now);
  }

  notify = ({ sha, runId, attempt, correlation, active, at }) => {
    if (!/^[a-f0-9]{40}$/.test(sha || "") || typeof active !== "boolean") return false;
    if (!Number.isFinite(at) || at > Date.now() + 5000 || Date.now() - at >= staleMs) return false;
    const validId = Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(attempt) && attempt > 0;
    const key = validId ? runId + ":" + attempt : null;
    const request = /^[a-f0-9]{24}$/.test(correlation || "") ? correlation : null;
    const id = key || request;
    if (!id) return false;
    if (active) {
      if (settled.has(id) || early?.at > at) return false;
      if (early?.at === at && early.key === id) return false;
      early = { sha, key: id, at };
    } else {
      if (!early || early.sha !== sha || (early.key !== key && early.key !== request)) return false;
      settled.set(early.key, Date.now());
      early = null;
      // The host can already hold the marker while its watch event is still
      // pending. Re-read before unlocking a tab on a gate cancellation.
      void refresh();
      return true;
    }
    reconcile();
    return true;
  };

  // NFS may miss filesystem events. Also check for a dead controller without
  // ever having to query the disk for each HTTP request.
  async function refresh() {
    if (checking) {
      again = true;
      return;
    }
    checking = true;
    try {
      do {
        again = false;
        const stat = await fs.promises.lstat(file).catch(error => {
          if (error.code === "ENOENT") return null;
          return undefined;
        });
        if (stop !== close) return;
        // On a transient mount error honor only the last known heartbeat.
        if (stat !== undefined) lastRenewal = stat?.isFile() ? stat.mtimeMs : 0;
        reconcile();
      } while (again);
    } finally {
      checking = false;
    }
  }

  const timer = setInterval(refresh, 2000);
  timer.unref();
  function close() {
    clearInterval(timer);
    clearTimeout(expiry);
    expiresAt = 0;
    watcher?.close();
    updating = false;
    notify = null;
    stop = null;
  }
  stop = close;
  try {
    watcher = fs.watch(directory, { persistent: false }, (_, name) => {
      if (!name || name === marker) void refresh();
    });
    watcher.on("error", () => watcher.close());
  } catch {
    // The shared mount may not support native filesystem events.
  }
  return refresh();
}

function connected(socket, adminLogin) {
  if (adminLogin || socket.data.role === "admin") {
    // Clear any active dialog on reconnect, including on older clients.
    socket.emit("release:update", false, { adminLogin: true });
    return;
  }
  socket.join("production-viewers");
  const sendStatus = () => socket.emit("release:update", active());
  socket.on("release:status", sendStatus);
  sendStatus();
}

module.exports = {
  start,
  stop: () => stop?.(),
  active,
  connected,
  signal,
  observe,
  receive: event => notify?.(event)
};
