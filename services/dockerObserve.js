"use strict";
/** Docker D2: bounded host reads and per-target permission-gated Socket.IO log relay. */
const updater = require("./systemUpdates");
const permissions = require("./permissionEngine");
const AppError = require("./appError");

const TARGET = /^[a-f0-9]{64}$/;
const TAILS = new Set([50, 100, 200, 500]);
const watchers = new Map();
const MAX_WATCHERS = 12;
const MAX_TARGETS = 3;
let timer = null;
let busy = false;
let reading = 0;
const generations = new WeakMap();

function authorize(user, grant) {
  if (!permissions.can(user, grant) || user?.role !== "admin") throw new AppError(403, "errors.forbidden");
}
function target(value) {
  if (typeof value !== "string" || !TARGET.test(value)) throw new AppError(400, "errors.validation");
  return value;
}
function tail(value) {
  const num = Number(value);
  if (!TAILS.has(num)) throw new AppError(400, "errors.validation");
  return num;
}
function safe(line) {
  return String(line || "")
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.:-]{4,}/gi, "$1 [REDACTED]")
    .replace(
      /\b([A-Za-z_]*(?:password|passwd|secret|token|api[_-]?key|authorization|cookie)[A-Za-z_]*\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1[REDACTED]"
    )
    .slice(0, 2048);
}
function entries(raw) {
  if (!Array.isArray(raw) || raw.length > 500) throw new Error("invalid_log_response");
  return raw
    .map(value => {
      const sanitized = safe(value);
      const match = sanitized.match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\s(.*)$/s);
      const timestamp = match ? match[1] : null;
      const text = match ? match[2] : sanitized;
      return { timestamp, text };
    })
    .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
}
async function limited(command) {
  if (reading >= 3) throw new AppError(503, "errors.service_unavailable");
  reading++;
  try {
    return await updater.run(command);
  } catch {
    throw new AppError(503, "errors.service_unavailable");
  } finally {
    reading--;
  }
}
async function detail(req, id) {
  authorize(req.user, "docker.read");
  const result = await limited("docker-detail " + target(id));
  if (result?.containerId !== id) throw new AppError(503, "errors.service_unavailable");
  return result;
}
const periods = new Map([
  ["1h", [30, 121]],
  ["24h", [300, 289]],
  ["7d", [1800, 337]]
]);
const knownActions = new Set([
  "die",
  "start",
  "stop",
  "restart",
  "oom",
  "destroy",
  "health_status: healthy",
  "health_status: unhealthy",
  "health_status: starting"
]);
const label = value => typeof value === "string" && /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,62})?$/.test(value);
const vector = values =>
  Array.isArray(values) && values.length === 6 && values.every(v => v === null || (Number.isFinite(v) && v >= 0));

async function history(req, id, period) {
  authorize(req.user, "docker.read");
  target(id);
  if (!periods.has(period)) throw new AppError(400, "errors.validation");
  const [step, max] = periods.get(period);
  const raw = await limited("docker-history " + id + " " + period);
  const invalid = () => new AppError(503, "errors.service_unavailable");
  if (
    raw?.containerId !== id ||
    raw.period !== period ||
    raw.step !== step ||
    !Number.isSafeInteger(raw.now) ||
    raw.now <= 0 ||
    raw.now > 8640000000000 ||
    !Array.isArray(raw.samples) ||
    raw.samples.length > max ||
    !Array.isArray(raw.events) ||
    raw.events.length > 100
  )
    throw invalid();
  const origin = Math.floor(raw.now / step) * step - (max - 1) * step;
  let previous = 0;
  const samples = raw.samples.map(row => {
    if (!Array.isArray(row)) throw invalid();
    const [at, avg, peak, count] = row;
    if (
      !Number.isSafeInteger(at) ||
      at % step !== 0 ||
      at <= previous ||
      at > raw.now ||
      at < origin ||
      !vector(avg) ||
      !vector(peak) ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      avg.some((v, i) => (v === null) !== (peak[i] === null) || v > peak[i] + 0.001)
    )
      throw invalid();
    previous = at;
    return { at, avg, peak, count };
  });
  const events = raw.events.map(row => {
    if (!Array.isArray(row)) throw invalid();
    const [at, action, exitCode, project, service] = row;
    if (
      !Number.isSafeInteger(at) ||
      at < origin * 1000 ||
      at > raw.now * 1000 ||
      !knownActions.has(action) ||
      !(exitCode === null || (action === "die" && Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255)) ||
      !label(project) ||
      !label(service)
    )
      throw invalid();
    return { at, action, exitCode, project, service };
  });
  const stale = at => !Number.isSafeInteger(at) || raw.now - at > 90 || at > raw.now;
  return {
    containerId: id,
    period,
    step,
    now: raw.now,
    host: typeof raw.host === "string" && /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,159}$/.test(raw.host) ? raw.host : null,
    limited: raw.limited === true,
    stale: stale(raw.collected),
    samples,
    events,
    eventsLimited: raw.eventsLimited === true,
    eventsStale: stale(raw.eventAt),
    eventGap: raw.eventGap === true
  };
}
async function load(id, count, since = 0) {
  const raw = await limited("docker-logs " + target(id) + " " + tail(count) + " " + since);
  if (raw?.containerId !== id || !["online", "unsupported"].includes(raw?.status))
    throw new AppError(503, "errors.service_unavailable");
  return {
    status: raw.status,
    containerId: id,
    collectedAt: raw.collectedAt || null,
    truncated: Boolean(raw.truncated),
    reason: raw.reason || null,
    lines: entries(raw.lines)
  };
}
async function logs(req, id, count) {
  authorize(req.user, "docker.logs");
  return load(id, count);
}
function download(req, res, id, count) {
  return logs(req, id, count).then(data => {
    if (data.status !== "online") throw new AppError(503, "errors.service_unavailable");
    res.set("Content-Type", "text/plain; charset=utf-8");
    res.set("Content-Disposition", 'attachment; filename="docker-logs-' + id.slice(0, 12) + '.txt"');
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "no-store");
    return res.send(
      (data.truncated ? "[TRUNCATED OR HISTORY GAP]\n" : "") +
        data.lines.map(line => (line.timestamp ? line.timestamp + " " : "") + line.text).join("\n")
    );
  });
}
function permitted(socket) {
  return (
    socket.connected &&
    socket.data.userId &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    socket.data.role === "admin" &&
    permissions.can(socket.data.user, "docker.logs")
  );
}
function consume(watch, snapshot) {
  const next = [];
  let cursor = watch.second;
  let counts = new Map();
  let prior = watch.counts;
  for (const line of snapshot.lines) {
    const second = line.timestamp ? Math.floor(new Date(line.timestamp).getTime() / 1000) : null;
    if (second == null || !Number.isFinite(second)) {
      next.push(line);
      continue;
    }
    if (second < cursor) continue;
    if (second > cursor) {
      cursor = second;
      counts = new Map();
      prior = new Map();
    }
    const key = line.timestamp + "\n" + line.text;
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    if (cursor === watch.second && n <= (prior.get(key) || 0)) continue;
    next.push(line);
  }
  watch.second = cursor;
  watch.counts = counts;
  return { ...snapshot, lines: next.slice(-500), truncated: snapshot.truncated || next.length > 500 };
}
async function subscribe(socket, payload) {
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  const id = target(payload?.containerId);
  const count = tail(payload?.tail ?? 100);
  if (!watchers.has(socket) && watchers.size >= MAX_WATCHERS) throw new AppError(503, "errors.service_unavailable");
  if (
    ![...watchers.values()].some(value => value.id === id) &&
    new Set([...watchers.values()].map(value => value.id)).size >= MAX_TARGETS
  )
    throw new AppError(503, "errors.service_unavailable");
  unsubscribe(socket);
  const epoch = generations.get(socket);
  const snapshot = await load(id, count);
  if (!permitted(socket) || generations.get(socket) !== epoch) throw new AppError(403, "errors.forbidden");
  const watch = { id, count, second: 0, counts: new Map() };
  consume(watch, snapshot);
  watchers.set(socket, watch);
  if (!timer) {
    timer = setInterval(() => {
      void publish();
    }, 4000);
    timer.unref?.();
  }
  return snapshot;
}
async function publish() {
  if (busy || !watchers.size) return;
  busy = true;
  try {
    for (const [socket, watch] of watchers) if (!permitted(socket)) unsubscribe(socket);
    const ids = [...new Set([...watchers.values()].map(watch => watch.id))];
    for (const id of ids) {
      const group = [...watchers].filter(([, watch]) => watch.id === id);
      if (!group.length) continue;
      try {
        const since = Math.min(...group.map(([, watch]) => Math.max(0, watch.second)));
        const data = await load(id, 500, since);
        for (const [socket, watch] of group) {
          if (!permitted(socket) || watchers.get(socket) !== watch) {
            unsubscribe(socket);
            continue;
          }
          const delta = consume(watch, data);
          if (delta.lines.length || delta.truncated || delta.status !== "online")
            socket.emit("system:docker-log", delta);
        }
      } catch {
        for (const [socket, watch] of group) {
          if (watchers.get(socket) === watch) {
            socket.emit("system:docker-log", { containerId: id, status: "offline", lines: [] });
            unsubscribe(socket);
          }
        }
      }
    }
  } finally {
    busy = false;
  }
}
function unsubscribe(socket) {
  generations.set(socket, (generations.get(socket) || 0) + 1);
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
module.exports = {
  detail,
  history,
  logs,
  download,
  subscribe,
  unsubscribe,
  close,
  safe,
  entries,
  consume,
  target,
  tail
};
