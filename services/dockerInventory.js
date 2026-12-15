/** Docker D1: bounded read-only inventory over the existing SSH host agent. */
const updater = require("./systemUpdates");
const permissions = require("./permissionEngine");
const AppError = require("./appError");
const presentation = require("./tablePresentation");

const watchers = new Set();
const summaryWatchers = new WeakSet();
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
let timer = null;
let pending = null;
let recent = null;
let recentAt = 0;
let revision = 0;

function permitted(socket) {
  return (
    socket.connected &&
    socket.data.role === "admin" &&
    socket.data.userId &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    permissions.can(socket.data.user, "docker.read")
  );
}

function offline(reason) {
  return { status: "offline", reason, collectedAt: null, host: null, total: null, containers: [], hasMore: false };
}

async function collect() {
  if (!(await updater.available())) return offline("host_agent_unavailable");
  const containers = [];
  let host = null;
  let total = 0;
  let collectedAt = null;
  let nextOffset = 0;
  try {
    for (let page = 0; page < MAX_PAGES && nextOffset !== null; page++) {
      const offset = nextOffset;
      const data = await updater.run("docker-inventory " + offset);
      if (
        data?.status !== "online" ||
        !Array.isArray(data.containers) ||
        data.containers.length > PAGE_SIZE ||
        data.offset !== offset ||
        !Number.isInteger(data.total) ||
        data.total < 0 ||
        (host !== null && host !== data.host)
      )
        throw new Error("invalid_inventory_response");
      host = data.host;
      total = data.total;
      collectedAt = data.collectedAt;
      containers.push(...data.containers);
      nextOffset = data.nextOffset;
      if (nextOffset !== null && (!Number.isInteger(nextOffset) || nextOffset <= offset || nextOffset % 100))
        throw new Error("invalid_inventory_cursor");
    }
    return { status: "online", host, collectedAt, total, containers, hasMore: nextOffset !== null, nextOffset };
  } catch {
    // A lost host must never display a cached healthy snapshot as live.
    return offline("host_agent_unavailable");
  }
}

async function snapshot(fresh = false) {
  if (!fresh && recent && Date.now() - recentAt < 3000) return recent;
  if (!pending)
    pending = collect()
      .then(value => {
        // Server ordering also covers offline samples, which lack a host timestamp.
        revision = Math.max(revision + 1, Date.now());
        value.snapshotId = revision;
        recent = value;
        recentAt = Date.now();
        return value;
      })
      .finally(() => {
        pending = null;
      });
  return pending;
}

function needsAttention(item) {
  if (item.state === "exited" && item.group === "one-shot" && item.exitCode === 0) return false;
  return item.health === "unhealthy" || ["dead", "restarting", "paused", "exited"].includes(item.state);
}

function summarize(data) {
  const items = data.containers || [];
  const counts = { all: items.length, running: 0, exited: 0, attention: 0 };
  for (const item of items) {
    if (item.state === "running" || item.state === "exited") counts[item.state]++;
    if (needsAttention(item)) counts.attention++;
  }
  return {
    status: data.status,
    host: data.host,
    snapshotId: data.snapshotId,
    counts: data.status === "online" ? counts : null,
    collectedAt: data.collectedAt,
    total: data.total,
    hasMore: data.hasMore,
    projects: [...new Set((data.containers || []).map(item => item.project).filter(Boolean))].sort()
  };
}
function filterText(value, max = 100) {
  const text = String(value || "").trim();
  if (text.length > max) throw new AppError(400, "errors.validation");
  return text;
}
async function page(query = {}) {
  const limit = query.limit === undefined ? 10 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AppError(400, "errors.validation");
  const state = filterText(query.state);
  if (state && !["all", "running", "exited", "attention"].includes(state)) throw new AppError(400, "errors.validation");
  const project = filterText(query.project);
  const q = filterText(query.q).toLocaleLowerCase();
  const cursor = filterText(query.cursor, 128);
  if (cursor && !/^[a-zA-Z0-9_.:-]+$/.test(cursor)) throw new AppError(400, "errors.validation");
  const tracked = filterText(query.track, 194).split(",").filter(Boolean);
  if (tracked.length > 3 || tracked.some(id => !/^[a-f0-9]{64}$/.test(id)))
    throw new AppError(400, "errors.validation");
  const offset = presentation.offset(query, limit);
  const data = await snapshot();
  const sorted =
    data.status === "online"
      ? data.containers
          .filter(item => {
            if (state === "attention" ? !needsAttention(item) : state && state !== "all" && item.state !== state)
              return false;
            if (project && project !== "all" && item.project !== project) return false;
            return [item.name, item.image, item.project, item.service, item.containerId].some(value =>
              String(value || "")
                .toLocaleLowerCase()
                .includes(q)
            );
          })
          .sort((a, b) => String(a.containerId).localeCompare(String(b.containerId)))
      : [];
  const remaining = cursor ? sorted.filter(item => String(item.containerId).localeCompare(cursor) > 0) : sorted;
  const start = offset ?? 0;
  const items = remaining.slice(start, start + limit);
  return {
    ...summarize(data),
    ...(tracked.length ? { present: tracked.filter(id => data.containers.some(item => item.containerId === id)) } : {}),
    ...(offset === null ? {} : { catalogTotal: data.containers.length }),
    items,
    filteredTotal: sorted.length,
    nextCursor: offset === null && remaining.length > limit && items.length ? String(items.at(-1).containerId) : null
  };
}
async function list(req) {
  if (!permissions.can(req.user, "docker.read")) throw new AppError(403, "errors.forbidden");
  const query = req.query || {};
  if (["limit", "cursor", "page", "q", "state", "project", "track"].some(key => query[key] !== undefined))
    return page(query);
  return snapshot(true);
}

async function publish() {
  if (!watchers.size) return;
  const data = await snapshot(true);
  for (const socket of watchers) {
    if (permitted(socket)) socket.emit("system:docker-inventory", summaryWatchers.has(socket) ? summarize(data) : data);
    else unsubscribe(socket);
  }
}

async function subscribe(socket, summaryOnly = false) {
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  if (summaryOnly) summaryWatchers.add(socket);
  else summaryWatchers.delete(socket);
  if (!timer) {
    timer = setInterval(() => publish().catch(() => {}), 15000);
    timer.unref?.();
  }
  const data = await snapshot();
  return summaryOnly ? summarize(data) : data;
}

function unsubscribe(socket) {
  watchers.delete(socket);
  summaryWatchers.delete(socket);
  if (!watchers.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}

function close() {
  watchers.clear();
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { list, page, summarize, snapshot, subscribe, unsubscribe, close, offline };
