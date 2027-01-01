const crypto = require("crypto");
const Device = require("../models/AndroidDevice");
const Command = require("../models/AndroidCommand");
const NetworkFlow = require("../models/AndroidNetworkFlow");
const Notification = require("../models/AndroidNotification");
const notifications = require("./androidNotifications");
const AppError = require("./appError");
const protocol = require("./androidProtocol");
const leaseGuard = require("./androidAutomationLeaseGuard");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const apiPagination = require("./apiPagination");
const tablePresentation = require("./tablePresentation");
const agents = new Map();
let automationListener = null;
function setAutomationListener(listener) {
  automationListener = typeof listener === "function" ? listener : null;
}
function automationOnline(id) {
  const agent = agents.get(String(id));
  return agent?.ready === true && agent.socket.connected;
}

const watchers = new Map();
const timers = new Map();
const activations = new Map();
const controlOperations = new Map(),
  dataOperations = new Map();
function serial(map, id, task) {
  const run = (map.get(id) || Promise.resolve()).catch(() => {}).then(task);
  map.set(id, run);
  return run.finally(() => {
    if (map.get(id) === run) map.delete(id);
  });
}
const errorCodes = new Set([
  "CONTROL_OFFLINE",
  "CONTROL_DISABLED",
  "INSPECT_REQUIRED",
  "SNAPSHOT_CHANGED",
  "SNAPSHOT_EXPIRED",
  "UI_CHANGED",
  "ELEMENT_MISSING",
  "ELEMENT_UNAVAILABLE",
  "ELEMENT_NOT_CLICKABLE",
  "ELEMENT_INVISIBLE",
  "IME_NOT_ENABLED",
  "IME_NOT_SELECTED",
  "INPUT_ACCESS_REQUIRED",
  "INPUT_UNSUPPORTED",
  "INPUT_NOT_FOCUSED",
  "INPUT_REJECTED",
  "INPUT_RESULT_UNKNOWN",
  "ACTION_RESULT_UNKNOWN",
  "ACCESSIBILITY_TIMEOUT",
  "ACCESSIBILITY_NO_WINDOW",
  "ACTION_REJECTED",
  "ACTION_FAILED",
  "ADB_SHELL_REQUIRED",
  "APP_NOT_INSTALLED",
  "APP_LAUNCH_FAILED",
  "APP_PACKAGE_INVALID",
  "APP_DIAGNOSTICS_FAILED",
  "APP_DIAGNOSTICS_TIMEOUT",
  "OCR_INVALID_IMAGE",
  "OCR_IMAGE_TOO_LARGE",
  "OCR_UNAVAILABLE",
  "OCR_TIMEOUT",
  "CAPTURE_UNAVAILABLE",
  "ON_DEVICE_CONFIRMATION",
  "AUTOMATION_BUSY"
]);
const receiptUpdate = {
  $set: { historyCleared: true },
  $unset: { actor: "", action: "", connectionId: "", createdAt: "", updatedAt: "", finishedAt: "", errorCode: "" }
};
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
  if (agent?.frame) socket.emit("android:frame", { id, ...agent.frame, cached: true });
  if (agent?.snapshot) socket.emit("android:snapshot", { id, ...agent.snapshot });
  if (agent?.network) socket.emit("android:network", { id, ...agent.network, flows: [] });
}
function unwatch(socket) {
  const id = watchers.get(socket);
  watchers.delete(socket);
  if (!id) return;
  const agent = agents.get(id);
  if (agent?.recording?.viewer === socket) finishRecording(id, agent, agent.recording.token);
  observation(id);
}
async function list(req) {
  assert(req, "android.read");
  const input = req.query || {};
  const { limit, before } = apiPagination.parse(input);
  const filter = input.available === "1" ? { revokedAt: null } : {};
  if (before) filter._id = { $lt: before };
  const match = tablePresentation.pattern(input.q);
  if (match) filter.name = match;
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Device, filter, input, {
    limit,
    select: "name model androidSdk lastSeen busy revokedAt",
    serialize: d => ({
      id: String(d._id),
      name: d.name,
      model: d.model,
      androidSdk: d.androidSdk,
      lastSeen: d.lastSeen,
      online: agents.get(String(d._id))?.ready === true,
      busy: d.busy,
      revoked: !!d.revokedAt
    })
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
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
async function revokeInternal(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  if (!(await audit.record(req, { action: "android.revoke", resource: "android-device", target: id })))
    throw new AppError(503, "android_agent.unavailable");
  await Device.updateOne({ _id: id }, { $set: { revokedAt: new Date(), controller: null, connectionId: null } });
  const mika = require("../models/Mika");
  await mika.Connection.updateOne(
    { device: id },
    { $set: { disabled: true, confirmed: false }, $unset: { secret: 1 } }
  );
  await mika.Schedule.updateMany({ device: id }, { $set: { enabled: false } });
  const agent = agents.get(id);
  if (agent?.recording) finishRecording(id, agent, agent.recording.token);
  agents.delete(id);
  agent?.socket.emit("revoked");
  agent?.socket.disconnect(true);
  for (const [s, watched] of watchers)
    if (watched === id) {
      s.emit("android:revoked", { id });
      unwatch(s);
    }
  await Command.updateMany({ device: id, state: { $in: ["prepared", "running"] } }, { $set: { state: "unknown" } });
  require("./realtime").emitLocalPermission("android.read", "android:changed", { id, revoked: true, online: false });
  return { revoked: true };
}
// A recorder lives only for the authenticated controller and this exact Agent connection.
function finishRecording(id, agent, token) {
  if (!agent?.recording || agent.recording.token !== token) return;
  clearTimeout(agent.recording.timer);
  agent.recording = null;
  agent.socket.emit("recorder_end", token);
  if (agents.get(id) === agent) emit(id, "android:recording-ended", {});
}
function renewRecording(id, agent) {
  const recording = agent.recording;
  clearTimeout(recording.timer);
  recording.timer = setTimeout(() => finishRecording(id, agent, recording.token), 60000);
  recording.timer.unref();
  agent.socket.emit("recorder_renew", recording.token);
}
async function claim(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  const owner = session(req);
  const row = await Device.findOneAndUpdate(
    {
      _id: id,
      revokedAt: null,
      mikaRun: null,
      $or: [{ controller: owner }, { controller: null }, { controllerUntil: { $lt: new Date() } }]
    },
    { $set: { controller: owner, controllerUntil: new Date(Date.now() + 60000) } },
    { returnDocument: "after" }
  );
  if (!row) throw new AppError(409, "android_agent.locked");
  const agent = agents.get(id);
  if (agent?.recording?.owner === owner && req.body?.recordId === agent.recording.token) renewRecording(id, agent);
  return { claimed: true };
}
async function release(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  await Device.updateOne({ _id: id, controller: session(req) }, { $set: { controller: null, controllerUntil: null } });
  const agent = agents.get(id);
  if (agent?.recording?.owner === session(req)) finishRecording(id, agent, agent.recording.token);
  return { released: true };
}
async function history(req, id) {
  assert(req, "android.read");
  protocol.deviceId(id);
  const input = req.query || {};
  const { limit, before } = apiPagination.parse(input);
  const match = tablePresentation.pattern(input.q);
  const filter = { device: id, historyCleared: { $ne: true } };
  if (before) filter._id = { $lt: before };
  if (match) filter.$or = ["action", "state"].map(field => ({ [field]: match }));
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Command, filter, input, {
    limit,
    select: "requestId action state createdAt finishedAt errorCode"
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
}
async function dispatchInternal(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  const cmd = protocol.command(req.body),
    owner = session(req),
    digest = protocol.digest(cmd);
  await leaseGuard.assertDispatchAllowed(req, id, owner);
  let prior = await Command.findOne({ requestId: cmd.requestId }).select("+digest").lean();
  if (prior) {
    if (String(prior.device) !== id || prior.session !== owner || prior.digest !== digest)
      throw new AppError(409, "android_agent.replay");
    return { requestId: cmd.requestId, state: prior.state, ...(prior.errorCode ? { errorCode: prior.errorCode } : {}) };
  }
  const agent = agents.get(id);
  if (!agent?.ready || !agent.socket.connected) throw new AppError(409, "android_agent.offline");
  const viewer =
    cmd.name === "record_begin" &&
    [...watchers].find(
      ([s, watched]) =>
        watched === id &&
        s.id &&
        s.id === req.body.viewerId &&
        s.data.authSessionId === owner &&
        s.connected &&
        canWatch(s) &&
        permissions.can(s.data.user, "android.write")
    )?.[0];
  if (cmd.name === "record_begin" && !viewer) throw new AppError(409, "android_agent.locked");
  if (agent.recording) {
    if (agent.recording.owner !== owner || agent.recording.token !== cmd.recordId || cmd.name === "record_begin")
      throw new AppError(409, "android_agent.locked");
  } else if (cmd.recordId && cmd.name !== "record_begin") throw new AppError(409, "android_agent.locked");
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
      mikaRun: null,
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
  if (!["inspect", "capture", "ocr", "network_stop", "app_diagnose"].includes(cmd.name)) {
    agent.snapshot = null;
    agent.inspectRequestId = null;
    emit(id, "android:snapshot", { snapshotId: null, elements: [] });
  }
  if (cmd.name === "inspect") {
    agent.snapshot = null;
    agent.inspectRequestId = null;
  }
  if (
    viewer &&
    viewer.connected &&
    watchers.get(viewer) === id &&
    canWatch(viewer) &&
    permissions.can(viewer.data.user, "android.write") &&
    !agent.recording
  ) {
    agent.recording = { owner, viewer, token: cmd.recordId, first: cmd.requestId };
    renewRecording(id, agent);
  }
  if (
    agent.recording?.token !== cmd.recordId ||
    (cmd.name === "record_begin" && agent.recording?.first !== cmd.requestId)
  ) {
    await Device.updateOne({ _id: id, busy: cmd.requestId }, { $set: { busy: null } });
    await Command.updateOne({ requestId: cmd.requestId }, { $set: { state: "failed", finishedAt: new Date() } });
    return { requestId: cmd.requestId, state: "failed" };
  }
  if (["record_stop", "record_cancel"].includes(cmd.name)) agent.recording.last = cmd.requestId;
  agent.socket.emit("command", cmd);
  const timer = setTimeout(async () => {
    timers.delete(cmd.requestId);
    const expired = await Command.updateOne(
      { requestId: cmd.requestId, state: "running" },
      { $set: { state: "unknown" } }
    ).catch(() => null);
    if (!expired?.modifiedCount) return;
    if (cmd.recordId && agent.recording?.token === cmd.recordId) {
      if (cmd.name.startsWith("record_")) finishRecording(id, agent, cmd.recordId);
      else agent.socket.emit("recorder_hold", cmd.recordId);
    }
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
    const agent = {
      socket,
      ready: false,
      frame: null,
      snapshot: null,
      ocr: null,
      ocrRequestId: null,
      lastFrame: 0,
      network: null,
      lastNetwork: 0
    };
    agents.set(id, agent);
    if (prior?.recording) finishRecording(id, prior, prior.recording.token);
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
            automationListener?.(id);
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
      "recorder_closed",
      guarded(token => finishRecording(id, agent, token))
    );
    socket.on(
      "frame",
      guarded(data => {
        const adaptive = Number.isSafeInteger(data?.seq) && data.seq > 0;
        if (!agent.ready || Date.now() - agent.lastFrame < (adaptive ? 85 : 450)) return;
        agent.lastFrame = Date.now();
        agent.frame = protocol.frame(data);
        if (!adaptive) return emit(id, "android:frame", agent.frame);
        const seq = data.seq;
        let replied = false;
        for (const [viewer, watched] of watchers) {
          if (!canWatch(viewer)) {
            unwatch(viewer);
            continue;
          }
          if (watched !== id) continue;
          viewer.volatile.timeout(2100).emit("android:frame", { id, ...agent.frame, adaptive: true }, (err, ok) => {
            if (err || replied || agents.get(id) !== agent || watchers.get(viewer) !== id || !canWatch(viewer)) return;
            replied = true;
            socket.emit("frame_ack", { seq, ok: ok === true });
          });
        }
      })
    );
    socket.on(
      "network",
      guarded(data =>
        serial(dataOperations, id, async () => {
          if (agents.get(id) !== agent) return;
          if (!agent.ready || Date.now() - agent.lastNetwork < 500) return;
          const batch = protocol.network(data);
          if (agent.network?.sessionId === batch.sessionId && batch.seq <= agent.network.seq) return;
          agent.lastNetwork = Date.now();
          agent.network = { ...batch, flows: [] };
          const visibleFlows = [];
          for (const flow of batch.flows) {
            try {
              const saved = await NetworkFlow.updateOne(
                {
                  cleared: { $ne: true },
                  device: id,
                  flowId: flow.flowId,
                  $or: [{ seq: { $lt: batch.seq } }, { seq: { $exists: false } }]
                },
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
              if (saved.matchedCount || saved.upsertedCount) visibleFlows.push(flow);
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
          if (agents.get(id) === agent) emit(id, "android:network", { ...batch, flows: visibleFlows });
        })
      )
    );
    socket.on(
      "notifications",
      guarded((data, ack) =>
        serial(dataOperations, id, async () => {
          if (agents.get(id) !== agent) return;
          if (!agent.ready || Date.now() - (agent.lastNotifications || 0) < 500) return;
          agent.lastNotifications = Date.now();
          const result = await notifications.ingest(id, data);
          if (agents.get(id) !== agent) return;
          if (result.items.length) emit(id, "android:notifications", { items: result.items });
          if (typeof ack === "function") ack({ ok: true, accepted: result.accepted });
        })
      )
    );
    socket.on(
      "result",
      guarded(data =>
        serial(controlOperations, id, async () => {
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
          const state = data.unknown === true ? "unknown" : data.ok === true ? "succeeded" : "failed";
          const errorCode = data.ok === true ? null : errorCodes.has(data.errorCode) ? data.errorCode : "ACTION_FAILED";
          if (state === "succeeded" && record.action === "inspect") {
            agent.snapshot = protocol.snapshot(data.data);
            agent.inspectRequestId = record.requestId;
            emit(id, "android:snapshot", agent.snapshot);
          }
          if (state === "succeeded" && record.action === "ocr") {
            // Ephemeral only, never save recognized screen text to MongoDB or audit logs.
            agent.ocr = protocol.ocr(data.data);
            agent.ocrRequestId = record.requestId;
            for (const [viewer, watched] of watchers) {
              if (
                watched === id &&
                canWatch(viewer) &&
                permissions.can(viewer.data.user, "android.write") &&
                permissions.can(viewer.data.user, "android.read")
              )
                viewer.emit("android:ocr", { id, requestId: record.requestId, ...agent.ocr });
            }
          }
          if (state === "succeeded" && record.action === "app_diagnose") {
            const diagnosis = protocol.diagnostics(data.data);
            // Ephemeral only: do not put logs in Mongo, command receipts, audit, or console.
            // Forward only to authenticated Admin viewers with write permission.
            for (const [viewer, watched] of watchers) {
              if (watched === id && canWatch(viewer) && permissions.can(viewer.data.user, "android.write"))
                viewer.emit("android:diagnostics", { id, requestId: record.requestId, ...diagnosis });
            }
          }
          clearTimeout(timers.get(record.requestId));
          timers.delete(record.requestId);
          await Command.updateOne({ _id: record._id }, { $set: { state, errorCode, finishedAt: new Date() } });
          await Device.updateOne(
            { _id: id, busy: record.requestId, connectionId: socket.id },
            { $set: { busy: null, lastSeen: new Date() } }
          );
          if (state === "unknown" && agent.recording) agent.socket.emit("recorder_hold", agent.recording.token);
          emit(id, "android:progress", { requestId: record.requestId, state, action: record.action, errorCode });
          if (
            agent.recording &&
            (record.requestId === agent.recording.last ||
              (record.requestId === agent.recording.first && state !== "succeeded"))
          )
            finishRecording(id, agent, agent.recording.token);
          changed(id);
        })
      )
    );
    socket.on("disconnect", () => {
      if (agents.get(id) !== agent) return;
      if (agent.recording) finishRecording(id, agent, agent.recording.token);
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
  for (const [id, agent] of agents) if (agent.recording) finishRecording(id, agent, agent.recording.token);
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
  const filter = { device: id, cleared: { $ne: true }, expiresAt: { $gt: new Date() } };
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
  const input = req.query || {};
  const { limit, before } = apiPagination.parse(input);
  if (before) filter._id = { $lt: before };
  const { nextCursor, ...page } = await tablePresentation.mongoPage(NetworkFlow, filter, input, {
    limit,
    select: "-device -expiresAt"
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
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

async function clearLogsInternal(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  session(req);
  const kind = req.params?.kind;
  if (!["commands", "network", "notifications", "all"].includes(kind)) throw new AppError(400, "android_agent.invalid");
  if (!(await Device.exists({ _id: id }))) throw new AppError(404, "android_agent.offline");
  const commandLogs = kind === "commands" || kind === "all",
    lock = "clear:" + crypto.randomUUID();
  if (commandLogs && !(await Device.findOneAndUpdate({ _id: id, busy: null }, { $set: { busy: lock } })))
    throw new AppError(409, "android_agent.locked");
  try {
    if (
      !(await audit.record(req, {
        action: "android.clear_logs",
        resource: "android-device",
        target: id,
        metadata: { kind }
      }))
    )
      throw new AppError(503, "android_agent.unavailable");
    await serial(dataOperations, id, async () => {
      if (commandLogs)
        await Command.updateMany({ device: id, state: { $nin: ["prepared", "running"] } }, receiptUpdate, {
          timestamps: false,
          overwriteImmutable: true
        });
      if (kind === "network" || kind === "all") {
        const fields = [
          "sessionId",
          "packageName",
          "packageNames",
          "ip",
          "port",
          "transport",
          "hostname",
          "hostnameSource",
          "tlsOffered",
          "tlsSelected",
          "handshake",
          "state",
          "sentBytes",
          "receivedBytes",
          "startedAt",
          "updatedAt",
          "requestId",
          "receivedAt"
        ];
        await NetworkFlow.updateMany(
          { device: id },
          { $set: { cleared: true }, $unset: Object.fromEntries(fields.map(k => [k, ""])) }
        );
        if (agents.get(id)?.network) agents.get(id).network.flows = [];
      }
      if (kind === "notifications" || kind === "all")
        await Notification.updateMany(
          { device: id },
          {
            $set: { cleared: true },
            $unset: { ciphertext: "", packageName: "", appName: "", postedAt: "", receivedAt: "" }
          }
        );
    });
    emit(id, "android:logs-cleared", { kind });
    return { cleared: true, kind };
  } finally {
    if (commandLogs) await Device.updateOne({ _id: id, busy: lock }, { $set: { busy: null } });
  }
}
async function removeInternal(req, id) {
  assert(req, "android.write");
  protocol.deviceId(id);
  session(req);
  if (!(await Device.exists({ _id: id }))) return { deleted: true };
  if (!(await audit.record(req, { action: "android.delete", resource: "android-device", target: id })))
    throw new AppError(503, "android_agent.unavailable");
  if (await Device.exists({ _id: id, mikaRun: { $ne: null } })) throw new AppError(409, "mika.busy");
  await revokeInternal(req, id);
  if (await Device.exists({ _id: id, mikaRun: { $ne: null } })) throw new AppError(409, "mika.busy");
  await require("../models/Mika").Connection.deleteOne({ device: id });
  await serial(dataOperations, id, async () => {
    await Command.updateMany({ device: id }, receiptUpdate, { timestamps: false, overwriteImmutable: true });
    await NetworkFlow.deleteMany({ device: id });
    await Notification.deleteMany({ device: id });
    await Device.deleteOne({ _id: id, revokedAt: { $ne: null } });
  });
  require("./realtime").emitLocalPermission("android.read", "android:changed", { id, deleted: true, online: false });
  return { deleted: true };
}
async function automationOcr(req, id, requestId) {
  assert(req, "android.read");
  protocol.deviceId(id);
  const owner = session(req);
  const record = await Command.findOne({
    device: id,
    requestId,
    session: owner,
    action: "ocr",
    state: "succeeded"
  })
    .select("connectionId")
    .lean();
  const agent = agents.get(id);
  if (
    !record ||
    !agent?.ready ||
    !agent.ocr ||
    agent.ocrRequestId !== requestId ||
    record.connectionId !== agent.socket.id ||
    !agent.socket.connected
  )
    throw new AppError(409, "android_agent.invalid");
  const valid = await Device.exists({
    _id: id,
    revokedAt: null,
    controller: owner,
    controllerUntil: { $gt: new Date() },
    connectionId: agent.socket.id
  });
  if (!valid) throw new AppError(409, "android_agent.locked");
  return protocol.ocr(agent.ocr);
}
async function automationSnapshot(req, id, requestId) {
  assert(req, "android.read");
  protocol.deviceId(id);
  const owner = session(req);
  const record = await Command.findOne({
    device: id,
    requestId,
    session: owner,
    action: "inspect",
    state: "succeeded"
  })
    .select("connectionId")
    .lean();
  const agent = agents.get(id);
  if (
    !record ||
    !agent?.ready ||
    !agent.snapshot ||
    agent.inspectRequestId !== requestId ||
    record.connectionId !== agent.socket.id ||
    !agent.socket.connected
  ) {
    throw new AppError(409, "android_agent.invalid");
  }
  const control = await Device.exists({
    _id: id,
    revokedAt: null,
    controller: owner,
    controllerUntil: { $gt: new Date() },
    connectionId: agent.socket.id
  });
  if (!control) throw new AppError(409, "android_agent.locked");
  return protocol.snapshot(agent.snapshot);
}
const dispatch = (req, id) => serial(controlOperations, id, () => dispatchInternal(req, id));
const revoke = (req, id) => serial(controlOperations, id, () => revokeInternal(req, id));
const clearLogs = (req, id) => serial(controlOperations, id, () => clearLogsInternal(req, id));
const remove = (req, id) => serial(controlOperations, id, () => removeInternal(req, id));
module.exports = {
  setAutomationListener,
  automationOnline,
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
  automationSnapshot,
  automationOcr,
  networkHistory,
  networkExport,
  clearLogs,
  remove
};
