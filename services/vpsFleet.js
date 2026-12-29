"use strict";
const crypto = require("node:crypto");
const ssh = require("./vpsSsh");
const Cluster = require("../models/VpsCluster"),
  Node = require("../models/VpsNode"),
  Operation = require("../models/VpsOperation"),
  Event = require("../models/VpsEvent");
const cipher = require("./secretCrypto"),
  policy = require("./vpsPlan"),
  audit = require("./audit"),
  AppError = require("./appError");
const watchers = new Set();
let publishing = null;
function authorized(socket) {
  return (
    socket.connected &&
    socket.data.adminAccessVerified === true &&
    !socket.data.sessionInvalid &&
    Number(socket.data.expiresAt) > Date.now() &&
    require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "loadbalancer.read")
  );
}
const validate = () => new AppError(400, "errors.validation");
const enrollmentCapacity = 32;
// The host agent's vpOptions() defaults to production even on a test web process.
const enrollmentEnvironment = config => config?.profile?.environment || "production";
function nodeRole(value = "app") {
  if (!["app", "worker"].includes(value)) throw new AppError(400, "vps.errors.invalid_role");
  return value;
}
function nodeView(row) {
  const { connectionEncrypted, desiredEncrypted, publicKey, enrollmentKey, intent, ...value } = row;
  return { ...value, id: String(row._id), credentialStored: true, bootstrapPending: Boolean(row.bootstrapExpiresAt) };
}
function operationView(row, history = []) {
  return {
    ...row,
    id: String(row._id),
    timing: policy.eta(row, history),
    input: undefined,
    requestKey: undefined,
    workerId: undefined
  };
}
async function cluster() {
  try {
    await Cluster.updateOne({ _id: "fleet" }, { $setOnInsert: { state: "unconfigured" } }, { upsert: true });
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
  return Cluster.findById("fleet").lean();
}
async function snapshot() {
  const [config, nodes, installing, operations, history] = await Promise.all([
    cluster(),
    Node.find({ activeRegistration: true }).sort({ _id: 1 }).limit(64).lean(),
    // A node can remain registered after cancellation. Count active work
    // independently of both registration state and the latest 20 receipts.
    Operation.countDocuments({
      state: { $in: ["queued", "running"] },
      action: { $in: ["add", "rebuild", "resume"] }
    }),
    Operation.find().sort({ _id: -1 }).limit(20).lean(),
    Operation.find({ state: "succeeded" })
      .sort({ _id: -1 })
      .limit(40)
      .select("action state startedAt finishedAt")
      .lean()
  ]);
  return {
    sequence: config.sequence || 0,
    checkedAt: new Date().toISOString(),
    cluster: { ...config, profileEncrypted: undefined, leaseOwner: undefined },
    enrollment: { environment: enrollmentEnvironment(config), capacity: enrollmentCapacity },
    installing,
    nodes: nodes.map(nodeView),
    operations: operations.map(row => operationView(row, history)),
    worker: {
      state: config.lastWorkerAt && Date.now() - new Date(config.lastWorkerAt) < 45000 ? "available" : "unavailable",
      lastSeenAt: config.lastWorkerAt || null
    }
  };
}
async function publish() {
  if (publishing) return publishing;
  publishing = (async () => {
    if (!watchers.size) return;
    const data = await snapshot();
    for (const socket of watchers) if (authorized(socket)) socket.emit("vps:fleet", data);
  })().finally(() => {
    publishing = null;
  });
  return publishing;
}
async function changed() {
  await Cluster.updateOne({ _id: "fleet" }, { $inc: { sequence: 1 } });
  await require("./realtimeCluster")
    .publish("vps-fleet-changed", {})
    .catch(() => {});
  await publish();
}
async function subscribe(socket) {
  watchers.add(socket);

  return snapshot();
}
function unsubscribe(socket) {
  watchers.delete(socket);
}
async function append(operation, step, code, data = {}, level = "info") {
  const row = await Operation.findOneAndUpdate(
    { _id: operation },
    { $inc: { sequence: 1 } },
    { returnDocument: "after" }
  )
    .select("sequence expiresAt")
    .lean();
  if (!row) return;
  const seq = row.sequence,
    _id = String(operation) + ":" + (seq % 512),
    safe = {};
  for (const [key, value] of Object.entries(data).slice(0, 16))
    if (/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(key))
      safe[key] =
        typeof value === "string"
          ? policy.redact(value)
          : (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" || value === null
            ? value
            : undefined;
  try {
    await Event.updateOne(
      { _id, $or: [{ sequence: { $lt: seq } }, { sequence: { $exists: false } }] },
      {
        $set: {
          operation,
          sequence: seq,
          at: new Date(),
          step: String(step).slice(0, 40),
          code: String(code).slice(0, 100),
          level,
          data: safe,
          expiresAt: row.expiresAt || new Date(Date.now() + 30 * 86400000)
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const event = await Event.findById(_id).lean();
  if (event?.sequence === seq) {
    await require("./realtimeCluster")
      .publish("vps-operation-event", event)
      .catch(() => {});
    publishEvent(event);
  }
  await changed();
}
function publishEvent(event) {
  for (const socket of watchers) if (authorized(socket)) socket.emit("vps:event", event);
}
async function materializeIntent(node) {
  const intent = node.intent;
  if (!intent) return null;
  let row;
  try {
    row = await Operation.findOneAndUpdate(
      { requestKey: intent.requestKey },
      {
        $setOnInsert: {
          action: intent.action,
          actor: intent.actor,
          node: node._id,
          requestKey: intent.requestKey,
          input: { revision: node.revision },
          steps: policy.plan(intent.action)
        }
      },
      { upsert: true, returnDocument: "after" }
    ).lean();
  } catch (e) {
    if (e.code !== 11000) throw e;
    row = await Operation.findOne({ requestKey: intent.requestKey }).lean();
    if (!row) throw new AppError(409, "errors.validation", { reason: "operation_in_progress" });
  }
  await supersedeBlocked(node._id, row);
  await Node.updateOne({ _id: node._id, "intent.requestKey": intent.requestKey }, { $set: { intent: null } });
  return operationView(row);
}
async function supersedeBlocked(node, operation) {
  if (!node || operation.action === "inspect") return;
  await Operation.updateMany(
    {
      node,
      _id: { $lt: operation._id },
      state: { $in: ["blocked", "failed"] },
      action: { $in: ["add", "rebuild", "resume", "drain"] }
    },
    { $set: { state: "cancelled", nextAttemptAt: null, finishedAt: new Date() } }
  );
}
async function recoverIntents() {
  const nodes = await Node.find({ activeRegistration: true, intent: { $ne: null } })
    .select("+intent")
    .limit(32)
    .lean();
  for (const node of nodes) await materializeIntent(node);
}
async function purgeCredentials() {
  const rows = await Node.find({ bootstrapExpiresAt: { $lte: new Date() } })
    .select("+connectionEncrypted +desiredEncrypted")
    .limit(32)
    .lean();
  for (const row of rows) {
    const connection = JSON.parse(cipher.decrypt(row.connectionEncrypted));
    delete connection.bootstrap;
    const desired = row.desiredEncrypted ? policy.connection(JSON.parse(cipher.decrypt(row.desiredEncrypted))) : null;
    await Node.updateOne(
      { _id: row._id, revision: row.revision, bootstrapExpiresAt: row.bootstrapExpiresAt },
      {
        $set: {
          connectionEncrypted: cipher.encrypt(JSON.stringify(connection)),
          desiredEncrypted: desired ? cipher.encrypt(JSON.stringify(desired)) : "",
          bootstrapExpiresAt: null
        }
      }
    );
  }
}
async function enqueue(req, action, node, input = {}, key) {
  const requestKey = policy.requestKey(req?.user?._id || "release", action, key);
  const existing = await Operation.findOne({ requestKey }).lean();
  if (existing) {
    if (String(existing.node || "") !== String(node || "")) throw new AppError(409, "errors.validation");
    return operationView(existing);
  }
  const entry = await audit.record(req, {
    action: "vps." + action + ".intent",
    resource: "vps",
    target: node || "fleet",
    metadata: { requestKey, revision: input.revision }
  });
  if (!entry) throw new AppError(503, "errors.service_unavailable");
  let row;
  try {
    row = await Operation.create({
      action,
      node,
      actor: req?.user?._id || null,
      requestKey,
      input,
      steps: policy.plan(action)
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    row = await Operation.findOne({ requestKey });
    if (!row) throw new AppError(409, "errors.validation", { reason: "operation_in_progress" });
  }
  await supersedeBlocked(node, row);
  await changed();
  return operationView(row.toObject());
}
async function create(req, input, key) {
  const data = policy.connection(input),
    bootstrap = policy.credential(input),
    role = nodeRole(input.role);
  const requestKey = policy.requestKey(req.user._id, "add", key),
    prior = await Operation.findOne({ requestKey }).lean();
  if (prior) return operationView(prior);
  const enrolled = await Node.findOne({ enrollmentKey: requestKey }).select("+intent").lean();
  if (enrolled)
    return (await materializeIntent(enrolled)) || operationView(await Operation.findOne({ requestKey }).lean());
  const config = await Cluster.findById("fleet").select("profile.environment").lean();
  const environment = input.environment === undefined ? enrollmentEnvironment(config) : input.environment;
  if (!["production", "test", "staging"].includes(environment))
    throw new AppError(400, "vps.errors.cluster_environment_mismatch");
  if (config?.profile?.environment && environment !== config.profile.environment)
    throw new AppError(409, "vps.errors.cluster_environment_mismatch");
  if (role === "worker" && !(await Node.exists({ activeRegistration: true, role: "app", state: "active" })))
    throw new AppError(409, "vps.errors.worker_requires_app_peer");
  if ((await Node.countDocuments({ activeRegistration: true })) >= enrollmentCapacity)
    throw new AppError(409, "vps.errors.fleet_capacity_limit", { reason: "fleet_capacity_limit" });
  const keys = ssh.keypair();
  const node = new Node({
    ...data,
    enrollmentKey: requestKey,
    intent: { requestKey, action: "add", actor: req.user._id },
    label: String(input.label || data.address)
      .trim()
      .slice(0, 120),
    environment,
    role,
    publicKey: keys.publicKey,
    connectionEncrypted: cipher.encrypt(
      JSON.stringify({
        bootstrap: { ...data, ...bootstrap },
        managed: { ...data, username: "root", privateKey: keys.privateKey }
      })
    ),
    bootstrapExpiresAt: new Date(Date.now() + 86400000)
  });
  const entry = await audit.record(req, {
    action: "vps.enroll.intent",
    resource: "vps",
    target: String(node._id),
    metadata: { address: data.address, fingerprint: data.fingerprint, requestKey }
  });
  if (!entry) throw new AppError(503, "errors.service_unavailable");
  try {
    await node.save();
  } catch (error) {
    if (error.code === 11000) {
      const concurrent = await Node.findOne({ enrollmentKey: requestKey }).select("+intent").lean();
      if (concurrent)
        return (await materializeIntent(concurrent)) || operationView(await Operation.findOne({ requestKey }).lean());
      throw new AppError(409, "vps.errors.host_already_enrolled", { reason: "host_already_registered" });
    }
    throw error;
  }
  const operation = await materializeIntent(node.toObject());
  await changed();
  return operation;
}
async function edit(req, id, input, key) {
  if (!policy.id(id) || !Number.isInteger(input.revision)) throw validate();
  const requestKey = policy.requestKey(req.user._id, "rebuild", key);
  const previous = await Operation.findOne({ requestKey }).lean();
  if (previous) return operationView(previous);
  const old = await Node.findOne({ _id: id, activeRegistration: true })
    .select("+connectionEncrypted +desiredEncrypted +intent")
    .lean();
  if (!old) throw new AppError(404, "errors.not_found");
  if (old.intent?.requestKey === requestKey) return materializeIntent(old);
  if (old.intent) throw new AppError(409, "errors.validation", { reason: "operation_in_progress" });
  if (old.revision !== input.revision) throw new AppError(409, "errors.validation");
  if (await Operation.exists({ node: id, state: { $in: ["queued", "running"] } }))
    throw new AppError(409, "errors.validation", { reason: "operation_in_progress" });
  const fields = {
    label: String(input.label || old.label)
      .trim()
      .slice(0, 120),
    role: input.role === undefined ? old.role : nodeRole(input.role)
  };
  const changedConnection = ["address", "port", "username", "fingerprint"].some(
    k => input[k] !== undefined && String(input[k]) !== String(old[k])
  );
  if (
    fields.role === "worker" &&
    !(await Node.exists({ _id: { $ne: id }, activeRegistration: true, role: "app", state: "active" }))
  )
    throw new AppError(409, "vps.errors.worker_requires_app_peer");
  const needsRebuild =
    changedConnection ||
    Boolean(input.password || input.privateKey) ||
    fields.role !== old.role ||
    input.rebuild === true;
  if (needsRebuild && !require("./adminPermissions").can(req.user, "vps.provision"))
    throw new AppError(403, "errors.forbidden");
  if (changedConnection || input.password || input.privateKey) {
    const desired = policy.connection({ ...old, ...input }),
      credentials = policy.credential(input);
    const transport = JSON.parse(cipher.decrypt(old.connectionEncrypted));
    const pending = old.desiredEncrypted ? policy.connection(JSON.parse(cipher.decrypt(old.desiredEncrypted))) : null;
    if (
      (changedConnection && transport.retired) ||
      (transport.previous &&
        pending &&
        ["address", "port", "username", "fingerprint"].some(k => String(desired[k]) !== String(pending[k])))
    )
      throw new AppError(409, "vps.errors.previous_host_cleanup_pending");
    fields.desiredEncrypted = cipher.encrypt(JSON.stringify({ ...desired, ...credentials }));
    fields.bootstrapExpiresAt = new Date(Date.now() + 86400000);
  }
  const auditEntry = await audit.record(req, {
    action: "vps.config.update.intent",
    resource: "vps",
    target: id,
    metadata: { revision: input.revision, requestKey }
  });
  if (!auditEntry) throw new AppError(503, "errors.service_unavailable");
  if (needsRebuild) fields.intent = { requestKey, action: "rebuild", actor: req.user._id };
  const result = await Node.findOneAndUpdate(
    { _id: id, revision: input.revision, intent: null },
    { $set: fields, $inc: { revision: 1 } },
    { returnDocument: "after" }
  )
    .select("+intent")
    .lean();
  if (!result) throw new AppError(409, "errors.validation");
  await audit.record(req, {
    action: "vps.config.update",
    resource: "vps",
    target: id,
    metadata: { revision: result.revision, connectionChanged: changedConnection }
  });
  if (needsRebuild) {
    const op = await materializeIntent(result);
    await changed();
    return op;
  }
  await changed();
  return { node: nodeView(result) };
}
async function act(req, id, action, input, key) {
  const prior = await Operation.findOne({ requestKey: policy.requestKey(req.user._id, action, key) }).lean();
  if (prior) {
    if (String(prior.node) !== id) throw new AppError(409, "errors.validation");
    return operationView(prior);
  }
  if (!policy.id(id) || !["remove", "inspect", "rebuild", "drain", "resume"].includes(action)) throw validate();
  const node = await Node.findById(id).lean();
  if (!node || !node.activeRegistration) throw new AppError(404, "errors.not_found");
  if (input.revision !== node.revision) throw new AppError(409, "errors.validation");
  if (action === "remove" && input.confirm !== id) throw validate();
  if (action !== "inspect" && (await Operation.exists({ node: id, state: { $in: ["queued", "running"] } })))
    throw new AppError(409, "errors.validation", { reason: "operation_in_progress" });
  return enqueue(req, action, id, { revision: node.revision }, key);
}
async function operation(req, id, action) {
  if (!policy.id(id)) throw validate();
  const old = await Operation.findById(id).lean();
  if (!old) throw new AppError(404, "errors.not_found");
  if (
    !require("./adminPermissions").can(
      req.user,
      old.action === "remove"
        ? "vps.remove"
        : old.action === "rollout"
          ? "vps.release"
          : old.action === "inspect"
            ? "vps.inspect"
            : "vps.provision"
    )
  )
    throw new AppError(403, "errors.forbidden");
  if (action === "retry") {
    if (!["blocked", "failed", "cleanup_pending"].includes(old.state)) throw new AppError(409, "errors.validation");
    if (old.action === "rollout" && old.result?.failedOperation) {
      const child = await Operation.findById(old.result.failedOperation).lean();
      if (child && ["blocked", "failed"].includes(child.state))
        await Operation.updateOne(
          { _id: child._id, state: child.state },
          {
            $set: { state: "queued", error: null, cancelRequested: false, nextAttemptAt: new Date(), finishedAt: null }
          }
        );
    }
    await Operation.updateOne(
      { _id: id, state: old.state },
      { $set: { state: "queued", error: null, cancelRequested: false, nextAttemptAt: new Date(), finishedAt: null } }
    );
  } else if (action === "cancel") {
    if (old.state === "queued")
      await Operation.updateOne({ _id: id, state: "queued" }, { $set: { state: "cancelled", finishedAt: new Date() } });
    else if (old.state === "running")
      await Operation.updateOne({ _id: id, state: "running" }, { $set: { cancelRequested: true } });
    else throw new AppError(409, "errors.validation");
  } else throw validate();
  await audit.record(req, { action: "vps.operation." + action, resource: "vps_operation", target: id });
  await changed();
  return { accepted: true };
}
async function events(id, after = 0, limit = 10, query = {}) {
  if (
    !policy.id(id) ||
    !Number.isSafeInteger(after) ||
    after < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw validate();
  const tablePresentation = require("./tablePresentation");
  const match = tablePresentation.pattern(query.q);
  const start = tablePresentation.offset(query, limit);
  const filter = { operation: id };
  if (match) filter.$or = ["step", "code"].map(field => ({ [field]: match }));
  if (start !== null) {
    const [items, total] = await Promise.all([
      Event.find(filter).sort({ sequence: 1 }).skip(start).limit(limit).lean(),
      Event.countDocuments(filter)
    ]);
    return { items, total };
  }
  filter.sequence = { $gt: after };
  const rows = await Event.find(filter)
    .sort({ sequence: 1 })
    .limit(limit + 1)
    .lean();
  return {
    items: rows.slice(0, limit),
    gap: Boolean(!match && after && rows[0]?.sequence > after + 1),
    nextCursor: rows.length > limit ? rows[limit - 1].sequence : null
  };
}
async function settings(req, input) {
  if (!Number.isInteger(input.revision) || typeof input.autoUpdate !== "boolean") throw validate();
  const result = await Cluster.findOneAndUpdate(
    { _id: "fleet", revision: input.revision },
    { $set: { autoUpdate: input.autoUpdate }, $inc: { revision: 1 } },
    { returnDocument: "after" }
  ).lean();
  if (!result) throw new AppError(409, "errors.validation");
  await audit.record(req, {
    action: "vps.cluster.settings",
    resource: "vps_cluster",
    target: "fleet",
    metadata: { autoUpdate: input.autoUpdate }
  });
  await changed();
  return { revision: result.revision, autoUpdate: result.autoUpdate };
}
module.exports = {
  publishEvent,
  recoverIntents,
  purgeCredentials,
  materializeIntent,
  snapshot,
  cluster,
  publish,
  changed,
  subscribe,
  unsubscribe,
  append,
  enqueue,
  create,
  edit,
  act,
  operation,
  events,
  settings,
  nodeView,
  operationView
};
