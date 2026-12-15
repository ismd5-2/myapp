"use strict";
const { z } = require("zod");
const { Policy, Client, Flow } = require("../../models/Mcp");
const AppError = require("../appError");
const access = require("./policy");
const catalog = require("./catalog");

function validRedirect(value) {
  try {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "[::1]"].includes(url.hostname) && url.port;
    return (
      url.href === value &&
      !url.username &&
      !url.password &&
      !/[?#*\\]/.test(value) &&
      (url.protocol === "https:" || (url.protocol === "http:" && !!loopback))
    );
  } catch {
    return false;
  }
}
const base = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{C}]+$/u),
  redirectUri: z.string().trim().max(512).refine(validRedirect),
  perMinute: z.number().int().min(1).max(30).default(30)
};
const registration = z.discriminatedUnion("tool", [
  z.strictObject({ ...base, tool: z.literal("task_status"), taskId: z.string().regex(/^[0-9a-f]{24}$/) }),
  z.strictObject({ ...base, tool: z.literal("system_health") }),
  z.strictObject({ ...base, tool: z.literal("task_watchlist"), taskIds: catalog.taskIds }),
  z.strictObject({ ...base, tool: z.literal("system_version") }),
  z.strictObject({ ...base, tool: z.literal("notifyvn_send") })
]);
function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, "mcp.invalid");
  return result.data;
}
function view(client, revision) {
  const grant = client.grant;
  const live = !client.paused && grant && grant.revision === revision && grant.refreshUntil > new Date();
  return {
    id: client._id,
    name: client.name,
    redirectUri: client.redirectUri,
    tool: client.tool,
    scope: catalog.scopes[client.tool],
    taskId: client.taskId ? String(client.taskId) : null,
    taskIds: client.tool === "task_watchlist" ? client.taskIds?.map(String) : undefined,
    paused: client.paused === true,
    pauseId: client.paused ? access.hash(client.generation) : undefined,
    perMinute: access.limitFor(client),
    used: client.requests?.filter(time => time.getTime() > Date.now() - 60000).length || 0,
    lastUsedAt: client.lastUsedAt || null,
    calls: client.calls || 0,
    authorizedUntil: live ? grant.refreshUntil : null
  };
}
async function overview(req) {
  access.requireGrant(req.user, "mcp.read");
  const [server, clients] = await Promise.all([
    access.policy(),
    Client.find({ owner: req.user._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(12)
      .select("+grant +binding +requests")
      .lean()
  ]);
  let origin = null;
  try {
    origin = access.origin();
  } catch {
    /* Keep stop and removal available after a site URL error. */
  }
  const items = await Promise.all(
    clients.map(async client => {
      const item = view(client, server.revision);
      item.originChanged = origin !== client.origin;
      if (
        item.authorizedUntil &&
        (!server.enabled || item.originChanged || !(await access.principal(client, client.grant)))
      )
        item.authorizedUntil = null;
      return item;
    })
  );
  return {
    enabled: server.enabled,
    revision: server.revision,
    endpoint: origin ? origin + "/mcp" : null,
    canManage: access.scoped(req.user),
    canAudit: access.scoped(req.user, "audit.read"),
    canSwitch: access.scoped(req.user) && access.scoped(req.user, "system.write"),
    tools: Object.keys(catalog.scopes).filter(name => catalog.permitted(req.user, name)),
    clients: items,
    limit: 12
  };
}
async function toggle(req) {
  access.requireGrant(req.user);
  access.requireGrant(req.user, "system.write");
  const { enabled, revision } = parse(z.strictObject({ enabled: z.boolean(), revision: z.string().max(64) }), req.body);
  const curr = await access.policy();
  if (curr.revision !== revision || enabled === curr.enabled) throw new AppError(409, "mcp.stale");
  if (enabled) {
    access.origin();
    await access.receipt(req, "enable", null, "admit", "verified");
  }
  try {
    const result = await Policy.updateOne(
      { _id: access.key, revision: revision === "off" ? { $exists: false } : revision },
      { $set: { revision: access.nonce(), enabled } },
      { upsert: revision === "off" }
    );
    if (!result.matchedCount && !result.upsertedCount) throw new AppError(409, "mcp.stale");
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, "mcp.stale");
    throw err;
  }
  access.changed();
  if (!enabled) await access.receipt(req, "disable", null, "allow", "stopped");
  return { enabled };
}
async function register(req) {
  access.requireGrant(req.user);
  const data = parse(registration, req.body);
  if (!catalog.permitted(req.user, data.tool)) throw new AppError(403, "errors.forbidden");
  const origin = access.origin();
  let binding;
  if (data.tool === "task_status" || data.tool === "task_watchlist") {
    const task = await catalog.selection(req.user, data);
    if (!task) throw new AppError(404, "mcp.task_unavailable");
    binding = task.binding;
  }
  const owner = req.user._id;
  await Client.init();
  const taken = new Set(await Client.distinct("slot", { owner }));
  const slot = Array.from({ length: 12 }, (_, i) => i).find(n => !taken.has(n));
  if (slot === undefined) throw new AppError(409, "mcp.limit");
  const client = { ...data, _id: "mcpc_" + access.nonce(), owner, slot, origin, binding, generation: access.nonce() };
  await access.receipt(req, "register", client, "admit", "verified");
  try {
    await Client.create(client);
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, "mcp.stale");
    throw err;
  }
  access.changed(owner);
  return view(client);
}
async function remove(req, forget) {
  access.requireGrant(req.user);
  const id = req.params.id;
  if (!access.isClient(id)) throw new AppError(404, "errors.not_found");
  const filter = { _id: id, owner: req.user._id };
  const client = forget ? await Client.findOneAndDelete(filter).lean() : await access.disconnect(filter);
  if (!client) throw new AppError(404, "errors.not_found");
  access.changed(client.owner);
  // Revocation must remain effective even if the log writer is down.
  await access.receipt(req, forget ? "remove" : "revoke", client, "allow", "manual");
  await Flow.deleteMany({ client: id, generation: client.generation });
  return { id };
}

async function owned(req) {
  const id = req.params.id;
  if (!access.isClient(id)) throw new AppError(404, "errors.not_found");
  const client = await Client.findOne({ _id: id, owner: req.user._id }).select("+binding").lean();
  if (!client) throw new AppError(404, "errors.not_found");
  return client;
}

async function setPaused(req, paused) {
  access.requireGrant(req.user);
  const client = await owned(req);
  const body = parse(
    paused ? z.strictObject({}) : z.strictObject({ pauseId: z.string().regex(/^[a-f0-9]{64}$/) }),
    req.body
  );
  if (Boolean(client.paused) === paused) throw new AppError(409, "mcp.stale");
  if (!paused) {
    // An old open tab cannot resume a later pause, even across a reconnect.
    if (body.pauseId !== access.hash(client.generation) || access.origin() !== client.origin)
      throw new AppError(409, "mcp.stale");
    if (!(await catalog.authorized(req.user, client))) throw new AppError(403, "errors.forbidden");
    await access.receipt(req, "resume", client, "admit", "verified");
  }
  // A pause wins against code exchange. Resume requires an exact generation.
  const previous = await Client.findOneAndUpdate(
    {
      _id: client._id,
      owner: req.user._id,
      ...(paused ? { paused: { $ne: true } } : { paused: true, generation: client.generation })
    },
    { $unset: { grant: 1 }, $set: { paused, generation: access.nonce() } },
    { returnDocument: "before" }
  ).lean();
  if (!previous) throw new AppError(409, "mcp.stale");
  access.changed(previous.owner);
  if (paused) await access.receipt(req, "pause", previous, "allow", "manual");
  await Flow.deleteMany({ client: previous._id, generation: previous.generation });
  return { id: previous._id, paused };
}

module.exports = { overview, register, remove, toggle, view, validRedirect, owned, setPaused };
