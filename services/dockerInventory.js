/** Docker D1: bounded read-only inventory over the existing SSH host agent. */
const updater = require("./systemUpdates");
const permissions = require("./permissionEngine");
const AppError = require("./appError");

const watchers = new Set();
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
let timer = null;
let pending = null;
let recent = null;
let recentAt = 0;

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
        recent = value;
        recentAt = Date.now();
        return value;
      })
      .finally(() => {
        pending = null;
      });
  return pending;
}

async function list(req) {
  if (!permissions.can(req.user, "docker.read")) throw new AppError(403, "errors.forbidden");
  return snapshot(true);
}

async function publish() {
  if (!watchers.size) return;
  const data = await snapshot(true);
  for (const socket of watchers) {
    if (permitted(socket)) socket.emit("system:docker-inventory", data);
    else unsubscribe(socket);
  }
}

async function subscribe(socket) {
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  if (!timer) {
    timer = setInterval(() => publish().catch(() => {}), 15000);
    timer.unref?.();
  }
  return snapshot();
}

function unsubscribe(socket) {
  watchers.delete(socket);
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

module.exports = { list, snapshot, subscribe, unsubscribe, close, offline };
