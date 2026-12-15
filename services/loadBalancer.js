const crypto = require("node:crypto");
const net = require("node:net");
const Config = require("../models/LoadBalancerConfig");
const Node = require("../models/ClusterCapacityNode");
const permissions = require("./permissionEngine");
const updater = require("./systemUpdates");
const audit = require("./audit");
const AppError = require("./appError");
const watchers = new Set();
let timer = null;
let pending = null;

function grant(user, value) {
  if (!permissions.can(user, value)) throw new AppError(403, "errors.forbidden");
}
function validate(input) {
  if (
    !Number.isInteger(input?.revision) ||
    input.revision < 0 ||
    !Array.isArray(input.nodes) ||
    input.nodes.length > 32
  )
    throw new AppError(400, "errors.validation");
  const ids = new Set(),
    slots = new Set(),
    instances = new Set();
  const nodes = input.nodes.map(value => {
    const node = Object.fromEntries(
      ["id", "name", "address", "instanceId", "slot", "notes"].map(key => [key, String(value?.[key] || "").trim()])
    );
    if (
      !/^[a-z][a-z0-9-]{1,39}$/.test(node.id) ||
      !node.name ||
      node.name.length > 100 ||
      node.notes.length > 500 ||
      node.instanceId.length > 100 ||
      !["", "a", "b"].includes(node.slot) ||
      (node.address && !net.isIP(node.address)) ||
      /[\x00-\x1f]/.test(node.name + node.notes + node.instanceId) ||
      ids.has(node.id) ||
      (node.slot && slots.has(node.slot)) ||
      (node.instanceId && instances.has(node.instanceId))
    )
      throw new AppError(400, "errors.validation");
    ids.add(node.id);
    if (node.slot) slots.add(node.slot);
    if (node.instanceId) instances.add(node.instanceId);
    return node;
  });
  return { revision: input.revision, nodes };
}
function command(input) {
  if (
    !["enable", "disable", "drain", "resume", "sync"].includes(input?.action) ||
    !/^[a-f0-9]{64}$/.test(input?.revision || "") ||
    (["drain", "resume"].includes(input.action) && !["a", "b"].includes(input.node)) ||
    (input.action === "disable" && !["a", "b"].includes(input.primary))
  )
    throw new AppError(400, "errors.validation");
  const payload = { action: input.action, revision: input.revision };
  if (["drain", "resume"].includes(input.action)) payload.node = input.node;
  if (input.action === "disable") payload.primary = input.primary;
  return "lb-control " + Buffer.from(JSON.stringify(payload)).toString("base64url");
}
function observed(nodes, now = Date.now()) {
  return nodes.map(item => {
    const age = now - new Date(item.measuredAt).getTime();
    return {
      instanceId: item._id,
      label: item.summary?.label || "",
      measuredAt: item.measuredAt,
      state: age >= 0 && age <= 150000 ? "active" : "stale",
      release: item.summary?.release || null,
      capacity: item.summary?.capacity || null,
      transport: item.summary?.clusterTransport || null
    };
  });
}
async function controller() {
  try {
    return await updater.run("lb-status");
  } catch {
    return { configured: false, available: false, reason: "agent_unavailable", nodes: [], history: [] };
  }
}
async function collect() {
  const [config, raw, host] = await Promise.all([
    Config.findById("cluster").lean(),
    Node.find({}).sort({ measuredAt: -1 }).limit(64).lean(),
    controller()
  ]);
  return {
    checkedAt: new Date().toISOString(),
    configuration: config ? { revision: config.revision, nodes: config.nodes } : { revision: 0, nodes: [] },
    controller: host,
    observed: observed(raw)
  };
}
async function snapshot() {
  if (!pending)
    pending = collect().finally(() => {
      pending = null;
    });
  return pending;
}
async function list(req) {
  grant(req.user, "loadbalancer.read");
  return snapshot();
}
async function save(req, input) {
  grant(req.user, "loadbalancer.write");
  const value = validate(input);
  let result;
  try {
    result = await Config.findOneAndUpdate(
      { _id: "cluster", revision: value.revision },
      { $set: { nodes: value.nodes }, $inc: { revision: 1 } },
      { returnDocument: "after", upsert: value.revision === 0, runValidators: true }
    ).lean();
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "loadbalancer.conflict");
    throw error;
  }
  if (!result) throw new AppError(409, "loadbalancer.conflict");
  await audit.record(req, {
    action: "loadbalancer.configure",
    resource: "loadbalancer",
    target: "cluster",
    metadata: { revision: result.revision, nodes: result.nodes.length }
  });
  await publish();
  return { revision: result.revision, nodes: result.nodes };
}
async function act(req, input) {
  grant(req.user, "loadbalancer.write");
  const cmd = command(input);
  const current = await controller();
  if (!current.configured || !current.available) throw new AppError(409, "loadbalancer.not_configured");
  if (current.revision !== input.revision) throw new AppError(409, "loadbalancer.conflict");
  await audit.record(req, {
    action: "loadbalancer.request",
    resource: "loadbalancer",
    target: input.node || "cluster",
    metadata: { action: input.action, primary: input.primary || "", requestId: crypto.randomUUID() }
  });
  let result;
  try {
    result = await updater.run(cmd);
  } catch (error) {
    const reason = String(error.message || "");
    const key = reason.includes("revision") ? "conflict" : reason.includes("busy") ? "busy" : "request_failed";
    throw new AppError(409, "loadbalancer." + key);
  }
  await audit.record(req, {
    action: "loadbalancer.accepted",
    resource: "loadbalancer",
    target: result.job?.id || "cluster",
    metadata: { action: input.action, node: input.node || "" }
  });
  await publish();
  return result;
}
function permitted(socket) {
  return (
    socket.connected &&
    socket.data.userId &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    permissions.can(socket.data.user, "loadbalancer.read")
  );
}
async function publish() {
  if (!watchers.size) return;
  const data = await snapshot();
  for (const socket of watchers) {
    if (permitted(socket)) socket.emit("system:loadbalancer", data);
    else unsubscribe(socket);
  }
}
async function subscribe(socket) {
  if (!permitted(socket)) throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  if (!timer) {
    timer = setInterval(() => publish().catch(() => {}), 10000);
    timer.unref?.();
  }
  try {
    return await snapshot();
  } catch (error) {
    unsubscribe(socket);
    throw error;
  }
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
module.exports = { list, save, act, subscribe, unsubscribe, close, validate, command, observed };
