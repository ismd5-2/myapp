const crypto = require("crypto");
const Device = require("../models/AndroidDevice");
const Command = require("../models/AndroidCommand");
const NetworkFlow = require("../models/AndroidNetworkFlow");
const notifications = require("./androidNotifications");
const AppError = require("./appError");
const protocol = require("./androidProtocol");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const agents = new Map();
const watchers = new Map();
const timers = new Map();
const activations = new Map();
let namespace = null;
const canWatch = socket =>
  socket.data.userId &&
  !socket.data.sessionInvalid &&
  Date.now() < socket.data.expiresAt &&
  permissions.can(socket.data.user, "android.read");
function assert(req, grant) {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
function session(req) {
  if (!req.authSessionId) throw new AppError(403, "errors.forbidden");
  return String(req.authSessionId);
}
function changed(id) {
  require("./realtime").emitLocalPermission("android.read", "android:changed", {
    id,
    online: agents.get(id)?.ready === true
  });
}
function emit(id, event, data) {
  for (const [socket, watched] of watchers) {
    if (!canWatch(socket)) {
      unwatch(socket);
      continue;
    }
    if (watched === id) socket.emit(event, { id, ...data });
  }
}
function observation(id) {
  const active = [...watchers].some(([s, watched]) => watched === id && canWatch(s));
  agents.get(id)?.socket.emit("observe", active);
}
async function watch(socket, id) {
  unwatch(socket);
  if (!canWatch(socket)) throw new AppError(403, "errors.forbidden");
  if (!id) return;
  protocol.deviceId(id);
  if (!(await Device.exists({ _id: id, revokedAt: null }))) throw new AppError(404, "android_agent.offline");
  if (!canWatch(socket) || !socket.connected) return;
  watchers.set(socket, id);
  observation(id);
  const agent = agents.get(id);
  if (agent?.frame) socket.emit("android:frame", { id, ...agent.frame });
  if (agent?.snapshot) socket.emit("android:snapshot", { id, ...agent.snapshot });
  if (agent?.network) socket.emit("android:network", { id, ...agent.network, flows: [] });
}
function unwatch(socket) {
  const id = watchers.get(socket);
  watchers.delete(socket);
  if (id) observation(id);
}
async function list(req) {
  assert(req, "android.read");
  const limit = 20,
    cursor = req.query.cursor ? protocol.deviceId(req.query.cursor) : null;
  const rows = await Device.find({ revokedAt: null, ...(cursor ? { _id: { $lt: cursor } } : {}) })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return {
    items: rows.slice(0, limit).map(d => ({
      id: String(d._id),
      name: d.name,
      model: d.model,
      androidSdk: d.androidSdk,
      lastSeen: d.lastSeen,
      online: agents.get(String(d._id))?.ready === true,
      busy: d.busy
    })),
    hasMore: rows.length > limit,
    cursor: rows.length > limit ? String(rows[limit - 1]._id) : null
  };
}
async function enroll(req) {
  assert(req, "android.write");
  const name = String(req.body.name || "").trim();
  if (!name || name.length > 120) throw new AppError(400, "android_agent.invalid");
  const secret = crypto.randomBytes(32).toString("hex");
  const row = new Device({ name, tokenHash: protocol.hash(secret), createdBy: req.user._id });
  if (!(await audit.record(req, { action: "android.enroll", resource: "android-device", target: row.id })))
    throw new AppError(503, "android_agent.unavailable");
  await row.save();
  changed(row.id);
  return { id: row.id, token: row.id + "." + secret };
}
async function revoke(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  if (!(await audit.record(req, { action: "android.revoke", resource: "android-device", target: id })))
    throw new AppError(503, "android_agent.unavailable");
  await Device.updateOne({ _id: id }, { $set: { revokedAt: new Date(), controller: null, connectionId: null } });
  const agent = agents.get(id);
  agents.delete(id);
  agent?.socket.disconnect(true);
  for (const [s, watched] of watchers)
    if (watched === id) {
      s.emit("android:revoked", { id });
      unwatch(s);
    }
  await Command.updateMany({ device: id, state: { $in: ["prepared", "running"] } }, { $set: { state: "unknown" } });
  changed(id);
  return { revoked: true };
}
async function claim(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  const owner = session(req);
  const row = await Device.findOneAndUpdate(
    {
      _id: id,
      revokedAt: null,
      $or: [{ controller: owner }, { controller: null }, { controllerUntil: { $lt: new Date() } }]
    },
    { $set: { controller: owner, controllerUntil: new Date(Date.now() + 60000) } },
    { new: true }
  );
  if (!row) throw new AppError(409, "android_agent.locked");
  return { claimed: true };
}
async function release(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  await Device.updateOne({ _id: id, controller: session(req) }, { $set: { controller: null, controllerUntil: null } });
  return { released: true };
}
async function history(req, id) {
  assert(req, "android.read");
  protocol.deviceId(id);
  const cursor = req.query.cursor ? protocol.deviceId(req.query.cursor) : null;
  const rows = await Command.find({ device: id, ...(cursor ? { _id: { $lt: cursor } } : {}) })
    .sort({ _id: -1 })
    .limit(21)
    .select("requestId action state createdAt finishedAt")
    .lean();
  return {
    items: rows.slice(0, 20),
    hasMore: rows.length > 20,
    cursor: rows.length > 20 ? String(rows[19]._id) : null
  };
}
async function dispatch(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  const cmd = protocol.command(req.body),
    owner = session(req),
    digest = protocol.digest(cmd);
  let prior = await Command.findOne({ requestId: cmd.requestId }).select("+digest").lean();
  if (prior) {
    if (String(prior.device) !== id || prior.session !== owner || prior.digest !== digest)
      throw new AppError(409, "android_agent.replay");
    return { requestId: cmd.requestId, state: prior.state };
  }
  const agent = agents.get(id);
  if (!agent?.ready || !agent.socket.connected) throw new AppError(409, "android_agent.offline");
  try {
    await Command.create({
      device: id,
      requestId: cmd.requestId,
      actor: req.user._id,
      session: owner,
      connectionId: agent.socket.id,
      action: cmd.name,
      digest,
      expiresAt: new Date(Date.now() + 7 * 86400000)
    });
  } catch (e) {
    if (e.code === 11000) throw new AppError(409, "android_agent.replay");
    throw e;
  }
  const reserved = await Device.findOneAndUpdate(
    {
      _id: id,
      revokedAt: null,
      controller: owner,
      controllerUntil: { $gt: new Date() },
      connectionId: agent.socket.id,
      busy: null
    },
    { $set: { busy: cmd.requestId } }
  );
  if (!reserved) {
    await Command.updateOne({ requestId: cmd.requestId }, { $set: { state: "failed", finishedAt: new Date() } });
    throw new AppError(409, "android_agent.locked");
  }
  if (
    !(await audit.record(req, {
      action: "android.command",
      resource: "android-device",
      target: id,
      metadata: { requestId: cmd.requestId, command: cmd.name }
    }))
  ) {
    await Device.updateOne({ _id: id, busy: cmd.requestId }, { $set: { busy: null } });
    await Command.updateOne({ requestId: cmd.requestId }, { $set: { state: "failed", finishedAt: new Date() } });
    throw new AppError(503, "android_agent.unavailable");
  }
  await Command.updateOne({ requestId: cmd.requestId }, { $set: { state: "running" } });
  if (agents.get(id) !== agent || !agent.socket.connected) {
    await Command.updateOne({ requestId: cmd.requestId }, { $set: { state: "unknown" } });
    return { requestId: cmd.requestId, state: "unknown" };
  }
  if (!["inspect", "capture", "network_stop"].includes(cmd.name)) {
    agent.snapshot = null;
    emit(id, "android:snapshot", { snapshotId: null, elements: [] });
  }
  agent.socket.emit("command", cmd);
  const timer = setTimeout(async () => {
    timers.delete(cmd.requestId);
    await Command.updateOne({ requestId: cmd.requestId, state: "running" }, { $set: { state: "unknown" } }).catch(
      () => {}
    );
    changed(id);
    emit(id, "android:progress", { requestId: cmd.requestId, state: "unknown" });
  }, 30000);
  timer.unref();
  timers.set(cmd.requestId, timer);
  changed(id);
  emit(id, "android:progress", { requestId: cmd.requestId, state: "running", action: cmd.name });
  return { requestId: cmd.requestId, state: "running" };
}
function init(io) {
  namespace = io.of("/android-agent");
  namespace.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== "string" || !/^[a-f0-9]{24}\.[a-f0-9]{64}$/.test(token)) throw Error();
      const [id, secret] = token.split(".");
      const device = await Device.findOne({ _id: id, revokedAt: null }).select("+tokenHash").lean();
      if (
        !device ||
        !crypto.timingSafeEqual(Buffer.from(device.tokenHash, "hex"), Buffer.from(protocol.hash(secret), "hex"))
      )
        throw Error();
      socket.data.deviceId = id;
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });
  namespace.on("connection", socket => {
    const id = socket.data.deviceId;
    const prior = agents.get(id);
    const agent = { socket, ready: false, frame: null, snapshot: null, lastFrame: 0, network: null, lastNetwork: 0 };
    agents.set(id, agent);
    prior?.socket.disconnect(true);
    const guarded =
      fn =>
      (...args) =>
        Promise.resolve()
          .then(() => {
            if (agents.get(id) !== agent) return;
            return fn(...args);
          })
          .catch(() => {
            socket.disconnect(true);
          });
    socket.on(
      "ready",
      guarded(async info => {
        if (agent.ready || agent.initializing) return;
        agent.initializing = true;
        const pending = (activations.get(id) || Promise.resolve())
          .catch(() => {})
          .then(async () => {
            if (agents.get(id) !== agent || !socket.connected) return;
            const row = await Device.findOneAndUpdate(
              { _id: id, revokedAt: null },
              {
                $set: {
                  connectionId: socket.id,
                  lastSeen: new Date(),
                  model: String(info?.model || "").slice(0, 120),
                  androidSdk: Number(info?.androidSdk) || 0,
                  busy: null
                }
              }
            );
            if (!row || agents.get(id) !== agent) return socket.disconnect(true);
            await Command.updateMany(
              { device: id, state: { $in: ["prepared", "running"] } },
              { $set: { state: "unknown" } }
            );
            agent.ready = true;
            observation(id);
            changed(id);
          });
        activations.set(id, pending);
        try {
          await pending;
        } finally {
          if (activations.get(id) === pending) activations.delete(id);
        }
      })
    );
    socket.on(
      "frame",
      guarded(data => {
        if (!agent.ready || Date.now() - agent.lastFrame < 800) return;
        agent.lastFrame = Date.now();
        agent.frame = protocol.frame(data);
        emit(id, "android:frame", agent.frame);
      })
    );
    socket.on(
      "network",
      guarded(async data => {
        if (!agent.ready || Date.now() - agent.lastNetwork < 500) return;
        const batch = protocol.network(data);
        if (agent.network?.sessionId === batch.sessionId && batch.seq <= agent.network.seq) return;
        agent.lastNetwork = Date.now();
        agent.network = { ...batch, flows: [] };
        for (const flow of batch.flows) {
          try {
            await NetworkFlow.updateOne(
              { device: id, flowId: flow.flowId, $or: [{ seq: { $lt: batch.seq } }, { seq: { $exists: false } }] },
              {
                $set: {
                  ...flow,
                  device: id,
                  sessionId: batch.sessionId,
                  seq: batch.seq,
                  receivedAt: new Date(),
                  expiresAt: new Date(Date.now() + 7 * 86400000)
                }
              },
              { upsert: true }
            );
          } catch (e) {
            if (e.code !== 11000) throw e;
          }
        }
        if (batch.flows.length) {
          const cutoff = await NetworkFlow.find({ device: id })
            .sort({ _id: -1 })
            .skip(4999)
            .limit(1)
            .select("_id")
            .lean();
          if (cutoff[0]) await NetworkFlow.deleteMany({ device: id, _id: { $lt: cutoff[0]._id } });
        }
        if (agents.get(id) === agent) emit(id, "android:network", batch);
      })
    );
    socket.on(
      "notifications",
      guarded(async (data, ack) => {
        if (!agent.ready || Date.now() - (agent.lastNotifications || 0) < 500) return;
        agent.lastNotifications = Date.now();
        const result = await notifications.ingest(id, data);
        if (agents.get(id) !== agent) return;
        if (result.items.length) emit(id, "android:notifications", { items: result.items });
        if (typeof ack === "function") ack({ ok: true, accepted: result.accepted });
      })
    );
    socket.on(
      "result",
      guarded(async data => {
        const record = await Command.findOne({
          device: id,
          connectionId: socket.id,
          requestId: String(data?.requestId || ""),
          state: { $in: ["running", "unknown"] }
        }).lean();
        if (!record) return;
        const current = await Device.exists({
          _id: id,
          revokedAt: null,
          connectionId: socket.id,
          busy: record.requestId
        });
        if (!current || agents.get(id) !== agent) return;
        const state = data.ok === true ? "succeeded" : "failed";
        if (state === "succeeded" && record.action === "inspect") {
          agent.snapshot = protocol.snapshot(data.data);
          emit(id, "android:snapshot", agent.snapshot);
        }
        clearTimeout(timers.get(record.requestId));
        timers.delete(record.requestId);
        await Command.updateOne({ _id: record._id }, { $set: { state, finishedAt: new Date() } });
        await Device.updateOne(
          { _id: id, busy: record.requestId, connectionId: socket.id },
          { $set: { busy: null, lastSeen: new Date() } }
        );
        emit(id, "android:progress", { requestId: record.requestId, state, action: record.action });
        changed(id);
      })
    );
    socket.on("disconnect", () => {
      if (agents.get(id) !== agent) return;
      agents.delete(id);
      Device.updateOne(
        { _id: id, connectionId: socket.id },
        { $set: { connectionId: null, lastSeen: new Date() } }
      ).catch(() => {});
      Command.updateMany(
        { device: id, connectionId: socket.id, state: { $in: ["prepared", "running"] } },
        { $set: { state: "unknown" } }
      ).catch(() => {});
      changed(id);
      emit(id, "android:progress", { state: "offline" });
    });
  });
}
function close() {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  activations.clear();
  watchers.clear();
  agents.clear();
  namespace = null;
}
function networkFilter(req, id) {
  assert(req, "android.read");
  protocol.deviceId(id);
  const filter = { device: id, expiresAt: { $gt: new Date() } };
  const q = String(req.query.q || "").trim();
  if (q.length > 253) throw new AppError(400, "android_agent.invalid");
  if (q) {
    const regex = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    filter.$or = [{ hostname: regex }, { ip: regex }, { packageName: regex }, { packageNames: regex }];
  }
  if (req.query.transport) {
    if (!["TCP", "UDP"].includes(req.query.transport)) throw new AppError(400, "android_agent.invalid");
    filter.transport = req.query.transport;
  }
  return filter;
}
async function networkHistory(req, id) {
  const filter = networkFilter(req, id);
  if (req.query.cursor) filter._id = { $lt: protocol.deviceId(req.query.cursor) };
  const rows = await NetworkFlow.find(filter).sort({ _id: -1 }).limit(21).select("-device -expiresAt").lean();
  return {
    items: rows.slice(0, 20),
    hasMore: rows.length > 20,
    cursor: rows.length > 20 ? String(rows[19]._id) : null
  };
}
async function networkExport(req, id) {
  const rows = await NetworkFlow.find(networkFilter(req, id))
    .sort({ _id: -1 })
    .limit(1001)
    .select("-device -expiresAt")
    .lean();
  return {
    format: "ismd5-network-metadata",
    version: 1,
    exportedAt: new Date().toISOString(),
    truncated: rows.length > 1000,
    items: rows.slice(0, 1000)
  };
}
module.exports = {
  init,
  close,
  watch,
  unwatch,
  list,
  enroll,
  revoke,
  claim,
  release,
  history,
  dispatch,
  networkHistory,
  networkExport
};
