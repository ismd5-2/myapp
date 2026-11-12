"use strict";
const crypto = require("node:crypto");
const Stream = require("../models/NginxStream");
const locks = require("./operationLock");
const manager = require("./nginxManager");
const permissions = require("./adminPermissions");
const bridge = require("./adminHostBridge");
const AppError = require("./appError");
const worker = crypto.randomBytes(12).toString("hex");
const viewers = new Map();
let timer,
  busy = false;
const keyOf = value => manager.digest([value.host, value.instance, value.source]);
function allowed(socket) {
  return (
    socket.connected &&
    socket.data.userId &&
    socket.data.adminAccessVerified &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    permissions.can(socket.data.user, "nginx.read") &&
    permissions.can(socket.data.user, "nginx.logs.read")
  );
}
async function subscribe(socket, body) {
  unsubscribe(socket);
  const generation = socket.data.nginxSubscriptionGeneration;
  if (viewers.size >= 16 || [...viewers.keys()].filter(peer => peer.data.userId === socket.data.userId).length >= 4)
    throw new AppError(429, "nginx_manager.stream_limit");
  if (!allowed(socket)) throw new AppError(403, "errors.forbidden");
  const input = manager.logInput(body);
  await manager.target(socket.data.user, body.host);
  const catalog = await manager.sources({ user: socket.data.user }, body.host, input.instance);
  if (!catalog.items.some(x => x.id === input.source)) throw new AppError(404, "errors.not_found");
  const spec = { host: body.host, instance: input.instance, source: input.source };
  const key = keyOf(spec);
  await locks.run(
    "nginx-stream-admit",
    async () => {
      const rows = await Stream.find({ purgeAt: { $gt: new Date() } })
        .limit(8)
        .lean();
      const active = rows.filter(row => Object.values(row.peers || {}).some(time => time > Date.now()));
      if (active.length >= 2 && !active.some(x => x._id === key)) throw new AppError(409, "nginx_manager.stream_limit");
      await Stream.updateOne(
        { _id: key },
        { $set: { ...spec, ["peers." + worker]: Date.now() + 30000, purgeAt: new Date(Date.now() + 60000) } },
        { upsert: true }
      );
    },
    { key: "nginx:stream-admission" }
  );
  if (generation !== socket.data.nginxSubscriptionGeneration || !allowed(socket)) {
    if (![...viewers.values()].some(x => x.key === key))
      await Stream.updateOne({ _id: key }, { $unset: { ["peers." + worker]: "" } });
    throw new AppError(403, "errors.forbidden");
  }
  // Admission awaited host/Mongo work; concurrent viewers must recheck local quotas.
  if (viewers.size >= 16 || [...viewers.keys()].filter(peer => peer.data.userId === socket.data.userId).length >= 4) {
    if (![...viewers.values()].some(x => x.key === key))
      await Stream.updateOne({ _id: key }, { $unset: { ["peers." + worker]: "" } });
    throw new AppError(429, "nginx_manager.stream_limit");
  }
  viewers.set(socket, {
    ...spec,
    key,
    query: input.query,
    filters: { status: input.status, ip: input.ip, since: input.since, until: input.until }
  });
  if (!timer) {
    timer = setInterval(() => tick().catch(() => {}), 2000);
    timer.unref();
  }
  return { watching: true, source: input.source };
}
function unsubscribe(socket) {
  socket.data.nginxSubscriptionGeneration = (socket.data.nginxSubscriptionGeneration || 0) + 1;
  const spec = viewers.get(socket);
  viewers.delete(socket);
  if (spec && ![...viewers.values()].some(x => x.key === spec.key))
    Stream.updateOne({ _id: spec.key }, { $unset: { ["peers." + worker]: "" } }).catch(() => {});
  if (!viewers.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}
async function deliver(packet) {
  if (!packet || typeof packet.key !== "string" || !packet.data || JSON.stringify(packet).length > 262144) return;
  for (const [socket, spec] of viewers) {
    if (!allowed(socket)) {
      unsubscribe(socket);
      continue;
    }
    if (spec.key !== packet.key) continue;
    try {
      const current = await require("./auth").verifySession(socket.data.authToken);
      await manager.target(current.user, spec.host);
      manager.allowed(current.user, "nginx.logs.read");
      if (!allowed(socket)) continue;
      const data = {
        ...packet.data,
        lines: packet.data.lines.filter((line, index) => {
          if (spec.query && !line.toLowerCase().includes(spec.query.toLowerCase())) return false;
          const record = packet.data.records?.[index] || {},
            f = spec.filters || {};
          if (
            f.status &&
            (record.status == null ||
              (f.status.endsWith("xx")
                ? Math.floor(record.status / 100) !== Number(f.status[0])
                : record.status !== Number(f.status)))
          )
            return false;
          if (f.ip && record.ip !== f.ip) return false;
          if (f.since != null && (record.at == null || record.at < f.since)) return false;
          if (f.until != null && (record.at == null || record.at > f.until)) return false;
          return true;
        })
      };
      socket.emit("nginx:logs", {
        ...data,
        key: spec.key,
        host: spec.host,
        instance: spec.instance,
        source: spec.source
      });
    } catch {
      unsubscribe(socket);
    }
  }
}
async function tick() {
  if (busy) return;
  busy = true;
  try {
    for (const [socket] of viewers) if (!allowed(socket)) unsubscribe(socket);
    const unique = new Map([...viewers.values()].map(x => [x.key, x]));
    for (const [key] of unique)
      await Stream.updateOne(
        { _id: key },
        {
          $set: { ["peers." + worker]: Date.now() + 30000, purgeAt: new Date(Date.now() + 60000) }
        }
      );
    if (!unique.size) return;
    await locks.run(
      "nginx-stream-collect",
      async guard => {
        const rows = await Stream.find({ purgeAt: { $gt: new Date() } })
          .sort({ _id: 1 })
          .limit(8)
          .lean();
        for (const row of rows.filter(x => Object.values(x.peers || {}).some(time => time > Date.now())).slice(0, 2)) {
          guard.assert();
          const data = await bridge.run(row.host, "nginx-logs", {
            instance: row.instance,
            source: row.source,
            cursor: row.cursor
          });
          guard.assert();
          await Stream.updateOne({ _id: row._id }, { $set: { cursor: data.cursor } });
          const packet = { key: row._id, data };
          await deliver(packet);
          await require("./realtimeCluster").publish("nginx-stream", packet);
        }
      },
      { key: "nginx:collector" }
    );
  } catch {
    // Lock contention or a failed host produces a bounded unavailable state, not healthy empty logs.
    for (const [socket, spec] of viewers)
      if (allowed(socket)) socket.emit("nginx:logs", { ...spec, unavailable: true });
  } finally {
    busy = false;
  }
}
function stop() {
  for (const socket of [...viewers.keys()]) unsubscribe(socket);
}
module.exports = { subscribe, unsubscribe, deliver, allowed, stop, tick };
