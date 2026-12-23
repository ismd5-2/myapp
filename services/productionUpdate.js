"use strict";

const fs = require("node:fs");
const path = require("node:path");

// The controller renews this marker every 20s under the exclusive deployment lock.
// This mount survives a container switch and is shared with the Fleet peers.
const marker = ".managed-production-update";
const staleMs = 90000;
let updating = false;
let stop;
let lastRenewal = 0;

function active() {
  const age = Date.now() - lastRenewal;
  return lastRenewal > 0 && age >= -5000 && age < staleMs;
}

function start(io, directory = path.join(__dirname, "..", "locales/runtime")) {
  if (stop) return;
  const file = path.join(directory, marker);
  let expiry,
    watcher,
    checking = false,
    again = false;

  function publish(value) {
    if (value === updating) return;
    updating = value;
    io?.to("production-viewers").emit("release:update", updating);
  }

  // Expire independently of the poll. A pending NFS read may never settle.
  function reconcile() {
    if (stop !== close) return;
    clearTimeout(expiry);
    const fresh = active();
    if (fresh) {
      expiry = setTimeout(reconcile, Math.max(1, Math.ceil(lastRenewal + staleMs - Date.now())));
      expiry.unref();
    } else lastRenewal = 0;
    publish(fresh);
  }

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
    lastRenewal = 0;
    watcher?.close();
    updating = false;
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
  if (socket.data.role !== "admin" && !adminLogin) {
    socket.join("production-viewers");
    socket.emit("release:update", active());
  } else socket.emit("release:update", false);
}

module.exports = { start, stop: () => stop?.(), active, connected };
