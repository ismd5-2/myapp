"use strict";
/** Opt-in primary host observer. Never read logs or dispatch Docker lifecycle commands. */
const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const ID = /^[a-f0-9]{64}$/;
const KINDS = ["agent", "oom", "exit", "unhealthy", "restarts"];
const SCOPE = "docker-watch";
const WINDOW_MS = 300000;
const identity = (path, kind) => path + "/" + kind;
const fresh = (at, now) => Number.isSafeInteger(at) && at <= now && now - at <= 90;
const validHost = host => typeof host === "string" && HOST.test(host);
let timer = null;
let pending = null;

function record(host, path, kind, at, critical, count = 1) {
  const message = "docker_watch." + kind;
  // Timestamp, severity and container ID must not split episodes of one service.
  return {
    host,
    path,
    message,
    module: SCOPE,
    level: critical ? "error" : "warn",
    alert: critical,
    error: { code: message, message: identity(path, kind) },
    docker: { at, count }
  };
}

function frame(host, inventory, batch, manual, now) {
  if (!validHost(host) || !Number.isSafeInteger(now)) throw Error("invalid_snapshot");
  const issues = new Map(),
    healthy = new Set();
  function add(path, kind, at, critical) {
    const key = identity(path, kind),
      prev = issues.get(key);
    issues.set(
      key,
      record(
        host,
        path,
        kind,
        Math.max(prev?.docker.at || 0, at),
        critical || prev?.alert === true,
        (prev?.docker.count || 0) + 1
      )
    );
  }
  const agent = "docker/primary";
  if (inventory?.status !== "online" || inventory.host !== host || !Array.isArray(inventory.containers)) {
    add(agent, "agent", now * 1000, true);
    return { issues, healthy };
  }
  const inventoryAt = Math.floor(Date.parse(inventory.collectedAt) / 1000);
  if (
    !fresh(inventoryAt, now) ||
    batch?.host !== host ||
    !fresh(batch.now, now) ||
    !fresh(batch.eventAt, batch.now) ||
    !fresh(batch.eventAt, now)
  ) {
    add(agent, "agent", now * 1000, true);
    return { issues, healthy };
  }
  if (
    inventory.hasMore ||
    inventory.total !== inventory.containers.length ||
    inventory.containers.length > 2000 ||
    batch.limited !== false ||
    batch.gap !== false ||
    !Array.isArray(batch.events) ||
    batch.events.length > 500
  )
    return { issues, healthy };
  healthy.add(identity(agent, "agent"));
  const grouped = new Map(),
    byId = new Map();
  for (const row of inventory.containers) {
    if (!row || !ID.test(row.containerId) || byId.has(row.containerId)) throw Error("invalid_inventory");
    if (
      !["external", "production"].includes(row.group) ||
      !LABEL.test(row.project || "") ||
      !LABEL.test(row.service || "")
    )
      continue;
    const path = "docker/" + row.project + "/" + row.service;
    let item = grouped.get(path);
    if (!item) grouped.set(path, (item = { healthy: true, manual: false, targets: [] }));
    const target = { row, events: [] };
    byId.set(row.containerId, target);
    item.targets.push(target);
    if (manual.has(row.containerId)) item.manual = true;
    if (row.health !== "healthy" || row.state !== "running") item.healthy = false;
  }
  for (const event of batch.events) {
    if (!Array.isArray(event) || event.length !== 6) throw Error("invalid_event");
    const [at, key, action, code, project, service] = event;
    if (!Number.isSafeInteger(at) || at > batch.now * 1000 || at < batch.now * 1000 - WINDOW_MS || !ID.test(key))
      throw Error("invalid_event");
    const target = byId.get(key);
    if (!target || target.row.project !== project || target.row.service !== service) continue;
    target.events.push({ at, action, code });
  }
  for (const [path, group] of grouped) {
    if (group.manual) continue;
    for (const { row, events } of group.targets) {
      const stopped = events.some(e => e.action === "stop");
      if (stopped) group.healthy = false;
      const oom = events.filter(e => e.action === "oom");
      for (const e of oom) add(path, "oom", e.at, true);
      if (
        !stopped &&
        row.state === "running" &&
        row.health === "unhealthy" &&
        Number.isSafeInteger(row.failingStreak) &&
        row.failingStreak >= 2
      )
        add(path, "unhealthy", batch.now * 1000, row.failingStreak >= 5);
      if (stopped) continue;
      const exits = events.filter(e => e.action === "die" && Number.isInteger(e.code) && e.code > 0 && e.code <= 255);
      for (const e of exits) {
        if (!oom.some(o => Math.abs(o.at - e.at) <= 5000))
          add(path, "exit", e.at, row.state === "dead" || row.state === "exited");
      }
      // Restart policies can emit die + start instead of an explicit restart.
      let waiting = false,
        cycles = 0;
      for (const e of [...events].sort((a, b) => a.at - b.at)) {
        if (e.action === "die") waiting = true;
        if (e.action === "start" && waiting) {
          cycles++;
          waiting = false;
        }
      }
      const count = Math.max(cycles, events.filter(e => e.action === "restart").length);
      if (count >= 3)
        add(
          path,
          "restarts",
          Math.max(...events.filter(e => ["restart", "start"].includes(e.action)).map(e => e.at)),
          count >= 5
        );
    }
    if (group.healthy)
      for (const kind of KINDS.slice(1)) {
        const key = identity(path, kind);
        if (!issues.has(key)) healthy.add(key);
      }
  }
  return { issues, healthy };
}

function transitions(host, view, rows, fingerprint) {
  const existing = new Map(rows.map(row => [row.fingerprint, row]));
  const changes = [];
  for (const value of view.issues.values()) {
    const row = existing.get(fingerprint(value));
    if (row?._trash || (row && !["resolved", "open"].includes(row.status))) continue;
    if (row?.status === "resolved" && !(value.docker.at > new Date(row.resolvedAt || row.lastSeenAt).getTime()))
      continue;
    if (row?.status === "open" && (row.severity === "critical") === value.alert) continue;
    changes.push({ type: "capture", value, observed: row || null });
  }
  for (const key of view.healthy) {
    const index = key.lastIndexOf("/");
    const row = existing.get(fingerprint(record(host, key.slice(0, index), key.slice(index + 1), 0, false)));
    if (row?.status === "open" && !row._trash) changes.push({ type: "resolve", row });
  }
  return changes;
}

function maintenance(release, now) {
  if (!Array.isArray(release?.history)) return true;
  const cutoff = now * 1000 - WINDOW_MS;
  return [release.state, ...release.history].some(
    row =>
      row &&
      (["running", "queued"].includes(row.status) ||
        Date.parse(row.finishedAt) >= cutoff ||
        Date.parse(row.startedAt) >= cutoff)
  );
}

async function tick(host, active) {
  if (!validHost(host) || !active()) return;
  const updater = require("./systemUpdates"),
    locks = require("./operationLock");
  const incidents = require("./incidents"),
    Incident = require("../models/Incident");
  const Slot = require("../models/OperationsAlertSlot");
  await locks.run(
    "docker-observer",
    async guard => {
      const now = Math.floor(Date.now() / 1000);
      const slot = "docker-watch:" + host + ":" + Math.floor(now / 60);
      if (await Slot.exists({ _id: slot }).maxTimeMS(1500)) return;
      const inventory = await require("./dockerInventory").snapshot();
      if (!active()) return;
      const online = inventory.status === "online" && inventory.host === host;
      let batch,
        manual = new Set();
      if (online) {
        const release = await updater.run("history");
        if (!active() || maintenance(release, now)) return;
        batch = await updater.run("docker-signals").catch(() => null);
        const recent = await require("../models/DockerOperation")
          .find({
            "preview.host": host,
            $or: [
              { status: "running" },
              { status: { $in: ["succeeded", "unknown"] }, startedAt: { $gte: new Date(now * 1000 - WINDOW_MS) } },
              { status: { $in: ["succeeded", "unknown"] }, finishedAt: { $gte: new Date(now * 1000 - WINDOW_MS) } }
            ]
          })
          .select("preview.containerId -_id")
          .limit(101)
          .lean()
          .maxTimeMS(2000);
        if (recent.length > 100) return;
        manual = new Set(recent.map(x => x.preview?.containerId));
      }
      const view = frame(host, inventory, batch, manual, Math.floor(Date.now() / 1000));
      const rows = await Incident.find({ module: SCOPE, host })
        .select("_id status lastSeenAt resolvedAt severity fingerprint episode _trash")
        .limit(10001)
        .lean()
        .maxTimeMS(3000);
      if (rows.length > 10000 || !active()) return;
      const changes = transitions(host, view, rows, incidents.fingerprint);
      for (const change of changes.slice(0, 20)) {
        guard.assert();
        if (!active()) return;
        if (change.type === "capture") await incidents.capture(change.value, { observed: change.observed });
        else
          await incidents.setStatus(change.row._id, "resolved", null, {
            expectedStatus: "open",
            lastSeenAt: change.row.lastSeenAt
          });
      }
      guard.assert();
      await Slot.create({ _id: slot, expiresAt: new Date((now + 180) * 1000) });
    },
    { key: "docker-watch:" + host }
  );
}

function start(enabled) {
  if (timer) return;
  timer = setInterval(() => {
    if (pending) return;
    const configured = () => require("./config").get("docker_incident_host", "");
    const host = configured();
    const active = () =>
      Boolean(timer) &&
      enabled() &&
      host === configured() &&
      !require("./maintenancePolicy").enabled() &&
      !require("./dockerMaintenance").current(host)?.active;
    if (!validHost(host) || !active()) return;
    pending = tick(host, active)
      .catch(error => {
        if (error?.code !== "operation_lock_busy" && error?.code !== 11000)
          require("./logger").warn("docker_watch.unavailable");
      })
      .finally(() => {
        pending = null;
      });
  }, 60000);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}
module.exports = { start, stop, frame, transitions, maintenance, tick };
