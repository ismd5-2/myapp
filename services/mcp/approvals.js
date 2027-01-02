"use strict";
const { mapClients } = require("./clientList");
// Proposals bind the exact registered target. The caller cannot supply a different target or approve its own request.
const requests = require("./requests");
const { z } = require("zod");
const { Approval, Client } = require("../../models/Mcp");
const native = require("../tasks/nativeActions");
const AppError = require("../appError");
const access = require("./policy");
const catalog = require("./catalog");
const conflict = () => new AppError(409, "mcp.stale");
const outcome = p => ({
  id: p._id,
  state: p.state === "pending" && p.expiresAt <= new Date() ? "expired" : p.state,
  expiresAt: p.expiresAt.toISOString()
});
const snapshot = doc =>
  access.hash(JSON.stringify([String(doc._id), doc.status, doc.version, doc.updatedAt, native.adapter(doc)?.id(doc)]));
function eligible(user, doc) {
  return (
    doc?.kind === "backup_verify" &&
    ["failed", "cancelled"].includes(doc.status) &&
    !!doc.metadata?.backupId &&
    native.control(doc, user).retry
  );
}
async function propose(user, client, args) {
  const id = access.hash(JSON.stringify([client._id, client.generation, args.eventId]));
  const previous = await Approval.findById(id).lean();
  if (previous) return outcome(previous);
  const custom = requests.has(client.tool);
  const task = custom ? null : await catalog.visible(user, String(client.taskId));
  const proof = custom ? await requests.resolve(user, client) : null;
  if (
    !(await catalog.authorized(user, client)) ||
    !(await access.current(client, client.grant.revision)) ||
    (custom ? !proof || proof.binding !== client.binding : !task || !eligible(user, task.doc))
  )
    throw conflict();
  const now = Date.now();
  const app = { client: client._id, generation: client.generation };
  await Approval.init();
  await Approval.updateMany(
    { ...app, state: "pending", expiresAt: { $lte: new Date(now) } },
    { $set: { state: "expired" } }
  );
  // One outstanding request, with at most one new notification in five minutes.
  if (await Approval.exists({ ...app, createdAt: { $gt: new Date(now - 300000) } })) {
    const existing = await Approval.findById(id).lean();
    if (existing) return outcome(existing);
    throw conflict();
  }
  let proposal;
  try {
    proposal = await Approval.create({
      ...app,
      _id: id,
      owner: user._id,
      revision: client.grant.revision,
      taskId: client.taskId,
      tool: client.tool,
      preview: proof?.preview,
      snapshot: custom ? proof.binding : snapshot(task.doc),
      state: "pending",
      expiresAt: new Date(now + 300000),
      retainUntil: new Date(now + 30 * 86400000)
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const existing = await Approval.findById(id).lean();
    if (!existing) throw conflict();
    return outcome(existing);
  }
  access.changed(user._id);
  if (client.alertRequests && access.scoped(user, "notifications.write")) {
    try {
      const message = require("../i18n").translate(globalThis.configs?.site_language || "vi", "mcp.approvalAlert");
      await require("../notifyVn").send(user._id, "MCP", "approval:" + client._id, { eventId: id, message });
      await Approval.updateOne({ _id: id }, { $set: { notified: true } });
    } catch {
      await Approval.updateOne({ _id: id }, { $set: { notified: false } });
    }
  }
  return outcome(proposal);
}
async function list(req) {
  access.requireGrant(req.user);
  if (!["task_retry_request", ...requests.names].some(n => catalog.permitted(req.user, n)))
    throw new AppError(403, "errors.forbidden");
  const owner = req.user._id;
  const policy = await access.policy();
  if (!policy.enabled) return { items: [] };
  const clients = Client.find({
    owner,
    tool: { $in: ["task_retry_request", ...requests.names] },
    paused: { $ne: true },
    "grant.revision": policy.revision,
    "grant.refreshUntil": { $gt: new Date() }
  }).select("+binding +grant");
  const permitted = (
    await mapClients(clients, async c =>
      access.usable(c, policy) && c.origin === access.origin() && (await access.principal(c, c.grant))
        ? { _id: c._id, generation: c.generation, name: c.name, parameters: c.parameters }
        : null
    )
  ).filter(Boolean);
  if (!permitted.length) return { items: [] };
  const records = await Approval.find({
    owner,
    $or: permitted.map(c => ({ client: c._id, generation: c.generation, revision: policy.revision }))
  })
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();
  return {
    items: records.map(record => ({
      ...outcome(record),
      name: permitted.find(c => c._id === record.client).name,
      tool: record.tool || "task_retry_request",
      route: requests.actions[record.tool]?.route,
      ...(record.taskId
        ? { taskId: String(record.taskId) }
        : { parameters: permitted.find(c => c._id === record.client).parameters, preview: record.preview }),
      at: record.createdAt,
      notified: record.notified
    }))
  };
}
async function source(user, proposal) {
  const client = await Client.findOne({
    _id: proposal.client,
    owner: user._id,
    generation: proposal.generation,
    tool: proposal.tool || "task_retry_request",
    ...(proposal.taskId ? { taskId: proposal.taskId } : {})
  })
    .select("+grant +binding")
    .lean();
  if (
    !client?.grant ||
    client.grant.refreshUntil <= new Date() ||
    client.grant.revision !== proposal.revision ||
    !(await access.current(client, proposal.revision)) ||
    !(await access.principal(client, client.grant))
  )
    throw conflict();
  return client;
}
async function decide(req) {
  access.requireGrant(req.user);
  if (!["task_retry_request", ...requests.names].some(n => catalog.permitted(req.user, n)))
    throw new AppError(403, "errors.forbidden");
  const args = z.strictObject({ accept: z.boolean() }).safeParse(req.body);
  if (!args.success || !/^[a-f0-9]{64}$/.test(req.params.id)) throw new AppError(400, "mcp.invalid");
  const filter = { _id: req.params.id, owner: req.user._id, state: "pending", expiresAt: { $gt: new Date() } };
  const record = await Approval.findOne(filter).lean();
  if (!record) throw conflict();
  const client = await source(req.user, record);
  const accept = args.data.accept;
  if (accept) {
    await access.receipt(req, "approval", client, "admit", requests.has(client.tool) ? client.tool : "verify_backup", {
      ref: record._id.slice(0, 16)
    });
  }
  const claim = await Approval.updateOne(
    { ...filter, expiresAt: { $gt: new Date() } },
    { $set: { state: accept ? "running" : "declined" } }
  );
  if (!claim.modifiedCount) throw conflict();
  access.changed(req.user._id);
  if (!accept) {
    await access.receipt(req, "approval", client, "deny", "declined");
    return { state: "declined" };
  }
  let entered = false;
  try {
    if (requests.has(client.tool)) {
      const proof = await requests.resolve(req.user, client);
      if (!proof || proof.binding !== record.snapshot || proof.binding !== client.binding) throw conflict();
      await source(req.user, record);
      if (record.expiresAt <= new Date()) throw conflict();
      const action = requests.actions[client.tool];
      if (action.apply) {
        entered = true;
        if (!(await action.apply(req.user, client.parameters, proof.preview, record._id))) {
          entered = false;
          throw conflict();
        }
      }
    } else {
      const current = await catalog.visible(req.user, String(client.taskId));
      if (!current || !eligible(req.user, current.doc) || snapshot(current.doc) !== record.snapshot) throw conflict();
      await require("../backgroundWrites").run(writer =>
        native.execute(req, current.doc, "retry", writer, async latest => {
          if (!eligible(req.user, latest) || snapshot(latest) !== record.snapshot) throw conflict();
          await source(req.user, record);
          if (record.expiresAt <= new Date()) throw conflict();
          entered = true;
        })
      );
    }
  } catch {
    const state = entered ? "unknown" : "invalid";
    await Approval.updateOne({ _id: record._id, state: "running" }, { $set: { state } });
    access.changed(req.user._id);
    await access.receipt(req, "approval", client, "deny", state);
    throw new AppError(409, entered ? "mcp.outcomeUnknown" : "mcp.stale");
  }
  const outcomeState = requests.actions[client.tool]?.route ? "reviewed" : "done";
  await Approval.updateOne({ _id: record._id, state: "running" }, { $set: { state: outcomeState } });
  access.changed(req.user._id);
  await access.receipt(
    req,
    "approval",
    client,
    "allow",
    requests.has(client.tool) ? "decision_recorded" : "verification_finished"
  );
  return { state: outcomeState };
}
module.exports = { propose, list, decide, eligible };
