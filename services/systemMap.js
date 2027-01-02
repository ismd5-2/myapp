"use strict";

const permissions = require("./adminPermissions");
const AppError = require("./appError");
const sources = require("./systemMapSources");
const dockerFleet = require("./dockerFleetView");

const maxHosts = 64,
  maxPerHost = 32,
  maxContainers = 160;
const workerStates = new Set(["busy", "idle", "draining", "offline"]);
const stopped = new Set(["dead", "exited", "paused", "restarting", "removing", "created"]);

function signal(kind, state, time, now, lifetime) {
  const at = time ? new Date(time).getTime() : NaN;
  const valid = Number.isFinite(at) && at > 0 && at <= now;
  const until = valid && lifetime ? at + lifetime : null;
  return {
    kind,
    state: valid && (!until || now < until) ? state : "unknown",
    at: valid ? at : null,
    until
  };
}

function peer(row, now) {
  const route = row.observed?.routing;
  const state =
    row.maintenance || route?.excluded === true
      ? "paused"
      : route?.ready === false || route?.healthy === false
        ? "attention"
        : route?.ready === true
          ? "ready"
          : "unknown";
  return {
    ...signal("peer", state, route?.checkedAt, now, 90000),
    id: String(row._id),
    label: String(row.label || "").slice(0, 120)
  };
}

function container(row, time, now, host) {
  const state = ["unhealthy", "starting"].includes(row.health)
    ? "attention"
    : row.state === "running"
      ? "running"
      : stopped.has(row.state)
        ? "stopped"
        : "unknown";
  const item = signal("container", state, time, now, 300000);
  if (host.state === "unknown") item.state = "unknown";
  if (item.until && host.until) item.until = Math.min(item.until, host.until);
  return { ...item, label: row.name };
}

function addContainers(hosts, fleet, primary, now, notes) {
  let left = maxContainers;
  for (const [i, host] of hosts.entries()) {
    let view = null;
    if (i === 0) {
      if (primary?.status === "online" && Array.isArray(primary.containers))
        view = { items: primary.containers, collectedAt: primary.collectedAt, limited: primary.hasMore };
    } else {
      try {
        view = dockerFleet.view(fleet[i - 1], now);
      } catch {
        // Ignore a malformed agent record without discarding the other hosts.
      }
    }
    if (!view?.collectedAt) {
      host.docker = "missing";
      continue;
    }
    const count = Math.min(left, maxPerHost);
    const names = view.items
      .slice(0, count)
      .filter(item => typeof item?.name === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/.test(item.name));
    if (view.limited || names.length < view.items.length) notes.add("limited");
    host.containers = names.map(row => container(row, view.collectedAt, now, host));
    left -= names.length;
    host.docker =
      view.stale || host.state === "unknown"
        ? "stale"
        : names.length
          ? "available"
          : view.items.length
            ? "limited"
            : "empty";
  }
}

function addWorkers(hosts, data, now, notes) {
  if (data.total > data.items.length) notes.add("limited");
  const byId = new Map(hosts.map(host => [host.id, host]));
  const detached = [];
  for (const row of data.items) {
    const state = workerStates.has(row.state) ? row.state : "unknown";
    const item = signal(row.kind === "fleet" ? "fleetWorker" : "coreWorker", state, row.lastSeenAt, now, 30000);
    item.label = /^[a-f0-9-]{8,64}$/i.test(row.id) ? row.id.slice(0, 8) : "";
    // Only the declared runtime identity can place a Worker. No label or IP joins.
    const host =
      row.host && row.nodeId === "primary:" + row.host
        ? hosts[0]
        : /^[a-f0-9]{24}$/.test(row.nodeId)
          ? byId.get(row.nodeId)
          : null;
    if (host) (host.workers ??= []).push(item);
    else detached.push(item);
  }
  return detached;
}

async function read(name, args, notes) {
  let timer;
  try {
    return await Promise.race([
      sources[name](...args),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 3500);
      })
    ]);
  } catch {
    notes.add(name);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function snapshot(req) {
  const { user } = req;
  const can = grant => permissions.can(user, grant);
  if (!can("system.read") || !can("loadbalancer.read")) throw new AppError(403, "errors.forbidden");
  if (!(await sources.eligible(user))) return { enabled: false };
  const notes = new Set();
  const docker = can("docker.read");
  const currentId = process.env.VPS_NODE_ID || "primary";
  const [fleet, inventory, workers, zone] = await Promise.all([
    read("fleet", [docker], notes),
    docker && currentId === "primary" ? read("docker", [], notes) : null,
    can("jobs.read") ? read("workers", [user], notes) : null,
    can("cloudflare.read") ? read("cloudflare", [], notes) : null
  ]);
  const app = await read("application", [], notes);
  const now = Date.now();
  const runtime = signal("application", app?.ready ? "ready" : "attention", app?.timestamp, now, 90000);
  const services = [];
  if (zone) services.push(signal("cloudflare", "configured", zone.checkedAt, now));
  if (can("database.read")) {
    services.push(
      signal("mongodb", app?.checks?.mongodb === "up" ? "connected" : "attention", app?.timestamp, now, 90000)
    );
  }
  if (can("cache.read")) {
    const redis = await read("redis", [], notes);
    services.push(
      signal(
        "redis",
        !redis?.configured ? "disabled" : redis.connected ? "connected" : "attention",
        redis ? now : null,
        now,
        90000
      )
    );
  }

  const primary = currentId === "primary" ? { ...runtime, kind: "primary" } : signal("primary", "unknown", null, now);
  primary.id = "primary";
  if (fleet?.length > maxHosts) notes.add("limited");
  const hosts = [primary, ...(fleet || []).slice(0, maxHosts).map(row => peer(row, now))];
  const current = hosts.find(host => host.id === currentId);
  if (current) current.serving = true;
  if (docker) addContainers(hosts, fleet, inventory, now, notes);
  const result = { enabled: true, measuredAt: now, runtime, services, hosts };
  if (workers) {
    result.detached = addWorkers(hosts, workers, now, notes);
    if (!workers.total) notes.add("noWorkers");
  }
  result.notes = [...notes];
  return result;
}

module.exports = { snapshot };
