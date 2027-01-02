"use strict";
const { mapClients } = require("./clientList");
const { z } = require("zod");
const { Policy, Client, Flow } = require("../../models/Mcp");
const AppError = require("../appError");
const access = require("./policy");
const catalog = require("./catalog");
const limits = require("./limits");
const sessions = require("./sessions");
const extensions = require("./extensions");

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
  durationHours: sessions.options.durationHours,
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{C}]+$/u),
  redirectUri: z.string().trim().max(512).refine(validRedirect),
  perMinute: z.number().int().min(1).max(30).default(30)
};
const proposals = require("./requests");
const facebook = require("../facebook/delegation");
const zalo = require("../zaloBot/delegation");
const rules = require("../zaloBot/policy");
const settings = require("./zaloSettings");
const facebookAccounts = require("../facebook/accounts");
const facebookInbox = require("../facebook/inbox");
const channels = [
  { key: "zalo", adapter: zalo, policy: rules, settings },
  { key: "telegram", adapter: zalo.telegram, policy: rules.telegram, settings: settings.telegram }
];
const botFor = tool => channels.find(item => item.adapter.tool === tool);
const registration = z.discriminatedUnion("tool", [
  z.strictObject({ ...base, tool: z.literal(facebook.tool), ...facebook.options }),
  ...channels.map(({ key, adapter, policy }) =>
    z.strictObject({
      ...base,
      tool: z.literal(adapter.tool),
      [key + "Groups"]: adapter.selection,
      [key + "BotRef"]: require("../zaloBot/common").ref.optional(),
      privatePolicy: policy.schema.optional()
    })
  ),
  ...proposals.names.map(name =>
    z.strictObject({ ...base, tool: z.literal(name), parameters: proposals.actions[name].schema })
  ),
  z.strictObject({ ...base, tool: z.literal("mika_task_propose"), mikaDevice: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.strictObject({
    ...base,
    ...sessions.options,
    ...limits.options,
    tool: z.literal("bundle"),
    tools: z.array(z.enum(catalog.bundleTools)).min(1).max(12),
    taskId: z
      .string()
      .regex(/^[0-9a-f]{24}$/)
      .optional(),
    taskIds: catalog.taskIds.optional()
  }),
  z.strictObject({ ...base, tool: z.literal("task_status"), taskId: z.string().regex(/^[0-9a-f]{24}$/) }),
  z.strictObject({ ...base, tool: z.literal("system_health") }),
  z.strictObject({ ...base, tool: z.literal("addon_report"), extension: extensions.extension }),
  z.strictObject({ ...base, tool: z.literal("task_watchlist"), taskIds: catalog.taskIds }),
  z.strictObject({ ...base, tool: z.literal("system_version") }),
  z.strictObject({
    ...base,
    tool: z.literal("task_retry_request"),
    taskId: z.string().regex(/^[0-9a-f]{24}$/),
    alertRequests: z.boolean().default(false)
  }),
  z.strictObject({ ...base, tool: z.literal("chatgpt_exchange") }),
  z.strictObject({ ...base, tool: z.literal("notifyvn_send") })
]);
function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new AppError(400, "mcp.invalid");
  return result.data;
}
function count(bucket, span) {
  return bucket?.start && Math.floor(bucket.start.getTime() / span) === Math.floor(Date.now() / span) ? bucket.used : 0;
}
function view(client, revision) {
  const grants = sessions.active(client, revision);
  const bundle = sessions.managed(client);
  return {
    id: client._id,
    name: client.name,
    redirectUri: client.redirectUri,
    tool: client.tool,
    ...(client.tool === facebook.tool
      ? { facebookChannel: client.facebookChannel, facebookNotify: client.facebookNotify === true }
      : {}),
    ...(client.tool === zalo.tool ? { zalo: client.zalo } : {}),
    ...(client.tool === zalo.telegram.tool ? { telegram: client.telegram } : {}),
    ...(proposals.has(client.tool) ? { parameters: client.parameters } : {}),
    ...(client.mikaDevice && { mikaDevice: String(client.mikaDevice) }),
    ...(client.tool === "addon_report" ? { extension: client.extension } : {}),
    alertRequests: client.alertRequests === true,
    scope: catalog.scope(client),
    boundary: client.boundary,
    validUntil: client.validUntil,
    targetRef: client.targetRef,
    tools: catalog.names(client),
    durationHours: client.durationHours ?? 8,
    durationRevision: access.hash(client.generation),
    independent: grants.some(g => g.independent === true),
    allowedIps: client.allowedIps || [],
    perHour: client.perHour,
    perDay: client.perDay,
    hourlyUsed: count(client.quota?.hour, 3600000),
    dailyUsed: count(client.quota?.day, 86400000),
    sessions: bundle ? grants.map(sessions.project) : [],
    taskId: client.taskId ? String(client.taskId) : null,
    taskIds: catalog.names(client).includes("task_watchlist") ? client.taskIds?.map(String) : undefined,
    paused: client.paused === true,
    pauseId: client.paused ? access.hash(client.generation) : undefined,
    perMinute: access.limitFor(client),
    used: client.requests?.filter(time => time.getTime() > Date.now() - 60000).length || 0,
    lastUsedAt: client.lastUsedAt || null,
    calls: client.calls || 0,
    authorizedUntil: grants.length ? new Date(Math.max(...grants.map(g => g.refreshUntil.getTime()))) : null
  };
}
async function overview(req) {
  access.requireGrant(req.user, "mcp.read");
  const server = await access.policy();
  const clients = Client.find({ owner: req.user._id })
    .sort({ createdAt: -1, _id: -1 })
    .select("+grant +sessions +binding +bindings +requests +quota");
  let origin = null;
  try {
    origin = access.origin();
  } catch {
    /* Keep stop and removal available after a site URL error. */
  }
  const summary = req.query?.view === "summary";
  const items = await mapClients(clients, async client => {
    if (sessions.managed(client)) {
      const live =
        access.usable(client, server) && server.enabled && origin === client.origin
          ? sessions.active(client, server.revision)
          : [];
      client.sessions = (
        await Promise.all(live.map(async g => ((await access.principal(client, g)) ? g : null)))
      ).filter(Boolean);
    }
    const item = view(client, server.revision);
    item.originChanged = origin !== client.origin;
    if (
      !sessions.managed(client) &&
      item.authorizedUntil &&
      (!access.usable(client, server) ||
        !server.enabled ||
        item.originChanged ||
        !(await access.principal(client, client.grant)))
    )
      item.authorizedUntil = null;
    if (summary) {
      return {
        id: item.id,
        name: item.name,
        tool: item.tool,
        paused: item.paused,
        pauseId: item.pauseId,
        originChanged: item.originChanged,
        calls: item.calls,
        lastUsedAt: item.lastUsedAt,
        authorizedUntil: item.authorizedUntil,
        dailyUsed: item.dailyUsed,
        perDay: item.perDay
      };
    }
    const bot = botFor(client.tool);
    if (bot && bot.adapter.permit(req.user)) item[bot.key] = await bot.settings.describe(req.user, client);
    return item;
  });
  if (summary) return { enabled: server.enabled, canManage: access.scoped(req.user), clients: items };
  const options = {};
  for (const { key, adapter, policy } of channels) {
    const choices = server.operations ? await adapter.available(req.user) : { bots: [], groups: [] };
    options[key + "Groups"] = choices.groups;
    options[key + "Bots"] = choices.bots;
    options[key + "Flags"] = await policy.flags();
    options[key + "Read"] = access.scoped(req.user, key + ".messages.read");
    options[key + "Raw"] = req.user.role === "admin" && options[key + "Read"];
    options[key + "PrivateReply"] = access.scoped(req.user, key + ".private.reply");
    options[key + "GroupSend"] = access.scoped(req.user, key + ".groups.send");
  }
  const facebookSetup = await facebookAccounts.overview(req.user);
  const configured = server.operations ? facebookSetup?.channels.filter(c => c.configured) || [] : [];
  const facebookChannels = configured.map(c => c.slot);
  return {
    enabled: server.enabled,
    revision: server.revision,
    halted: server.halted,
    operationsRevision: server.operationsRevision,
    operations: server.operations,
    canFlow: server.operations && require("./flows").permitted(req.user),
    actions: proposals.names
      .filter(name => server.operations && catalog.permitted(req.user, name))
      .map(name => ({ name, sample: proposals.actions[name].sample, revision: server.actions[name] || null })),
    endpoint: origin ? origin + "/mcp" : null,
    canChatgpt: catalog.permitted(req.user, "chatgpt_exchange"),
    canManage: access.scoped(req.user),
    canAudit: access.scoped(req.user, "audit.read"),
    canSwitch: access.scoped(req.user) && access.scoped(req.user, "system.write"),
    extensions: catalog.permitted(req.user, "addon_report") ? await extensions.list() : [],
    environment: require("../releaseIdentity").current().environment,
    directory: require("./directory").directory(req.user, server.operations, server.actions, configured),
    readTools: catalog.bundleTools.filter(
      name =>
        (!proposals.has(name) || server.actions[name]) &&
        (server.operations || !require("./observations").tools[name]?.advanced) &&
        catalog.permitted(req.user, name)
    ),
    facebookSetup,
    facebookNotify: configured.some(c => c.notify),
    facebookChannels,
    ...options,
    tools: Object.keys(catalog.scopes).filter(
      name =>
        (name !== "chatgpt_exchange" || server.operations) &&
        (!botFor(name) || server.operations) &&
        (name !== facebook.tool || server.operations) &&
        (!proposals.has(name) || server.actions[name]) &&
        (server.operations || !require("./observations").tools[name]?.advanced) &&
        catalog.permitted(req.user, name, facebookChannels)
    ),
    clients: items
  };
}
async function toggle(req) {
  access.requireGrant(req.user);
  access.requireGrant(req.user, "system.write");
  const { enabled, revision } = parse(z.strictObject({ enabled: z.boolean(), revision: z.string().max(64) }), req.body);
  const curr = await access.policy();
  if (curr.halted || curr.revision !== revision || enabled === curr.enabled) throw new AppError(409, "mcp.stale");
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
  if (!enabled) {
    await require("../zaloBot/outbox").cancel({ source: { $in: ["mcp", "consent"] } });
    await require("../zaloBot/inbox").cancel({});
    await require("../zaloBot/outbox").telegram.cancel({ source: { $in: ["mcp", "consent"] } });
    await require("../zaloBot/inbox").telegram.cancel({});
    await facebookInbox.cancel({});
    await access.receipt(req, "disable", null, "allow", "stopped");
  }
  return { enabled };
}
async function register(req) {
  access.requireGrant(req.user);
  const data = parse(registration, req.body);
  if (sessions.background(data)) access.requireGrant(req.user, "system.write");
  if (sessions.managed(data)) {
    const tools = new Set(data.tools);
    if (
      tools.size !== data.tools.length ||
      tools.has("task_status") !== Boolean(data.taskId) ||
      tools.has("task_watchlist") !== Boolean(data.taskIds)
    )
      throw new AppError(400, "mcp.invalid");
    if (data.validMinutes) {
      data.validUntil = new Date(Date.now() + data.validMinutes * 60000);
      delete data.validMinutes;
    }
    if (data.tools.some(n => require("./observations").tools[n]?.advanced)) {
      const p = await access.policy();
      if (!p.operations) throw new AppError(403, "errors.forbidden");
      data.operationsRevision = p.operationsRevision;
    }
    if (!limits.live(data)) throw new AppError(400, "mcp.invalid");
    if (!catalog.bundleAllowed(req.user, data)) throw new AppError(403, "errors.forbidden");
    if (data.targetRef && !(await limits.target(require("./observations").tools, req.user, data, Date.now())))
      throw new AppError(403, "errors.forbidden");
    data.bindings = {};
    for (const name of ["task_status", "task_watchlist"])
      if (tools.has(name)) {
        const selected = await catalog.selection(req.user, catalog.single(data, name));
        if (!selected) throw new AppError(404, "mcp.task_unavailable");
        data.bindings[name] = selected.binding;
      }
  } else if (data.tool !== facebook.tool && !catalog.permitted(req.user, data.tool))
    throw new AppError(403, "errors.forbidden");
  const origin = access.origin();
  let binding;
  if (data.tool === "chatgpt_exchange") {
    const p = await access.policy();
    if (!p.operations) throw new AppError(403, "errors.forbidden");
    data.operationsRevision = p.operationsRevision;
  }
  if (data.tool === facebook.tool) {
    const p = await access.policy();
    const cfg = await facebookAccounts.get(data.facebookChannel);
    if (!p.operations || !facebook.eligible(req.user) || cfg?.owner !== String(req.user._id))
      throw new AppError(403, "errors.forbidden");
    data.operationsRevision = p.operationsRevision;
    data.boundary = require("../releaseIdentity").current().environment;
    if (!facebook.valid(data, cfg)) throw new AppError(400, "mcp.invalid");
    binding = facebook.binding(data, cfg);
    if (!binding) throw new AppError(400, "mcp.invalid");
  }
  const bot = botFor(data.tool);
  if (bot) {
    const { adapter, key } = bot;
    const p = await access.policy();
    if (!p.operations) throw new AppError(403, "errors.forbidden");
    const selected = await adapter.bind(req.user, data[key + "Groups"], {
      botRef: data[key + "BotRef"],
      privatePolicy: data.privatePolicy
    });
    data[key + "Version"] = 1;
    data[key + "Routes"] = selected.routes;
    delete data[key + "BotRef"];
    delete data.privatePolicy;
    binding = selected.binding;
    data[key] = selected.snapshot;
    data.operationsRevision = p.operationsRevision;
    data.boundary = require("../releaseIdentity").current().environment;
    delete data[key + "Groups"];
  }
  if (proposals.has(data.tool)) {
    const p = await access.policy();
    if (!p.operations || !p.actions[data.tool]) throw new AppError(403, "errors.forbidden");
    data.boundary = require("../releaseIdentity").current().environment;
    data.operationsRevision = p.operationsRevision;
    data.actionRevision = p.actions[data.tool];
    const verified = await proposals.resolve(req.user, data);
    if (!verified) throw new AppError(409, "mcp.stale");
    binding = verified.binding;
  }
  if (data.tool === "mika_task_propose") {
    const c = await require("../../models/Mika")
      .Connection.findOne({ device: data.mikaDevice, owner: req.user._id, confirmed: true, verifiedAt: { $ne: null } })
      .lean();
    if (!c) throw new AppError(409, "mika.invalid");
    binding = require("../mika/policy").binding(c);
  }
  if (data.tool === "addon_report") {
    const item = await extensions.resolve(data.extension);
    if (!item) throw new AppError(409, "mcp.extensionStale");
    data.extension = item.info;
    binding = item.revision;
  }
  if (data.alertRequests) access.requireGrant(req.user, "notifications.write");
  if (["task_status", "task_watchlist", "task_retry_request"].includes(data.tool)) {
    const task = await catalog.selection(req.user, data);
    if (!task || (data.tool === "task_retry_request" && !require("./approvals").eligible(req.user, task.docs[0])))
      throw new AppError(404, "mcp.task_unavailable");
    binding = task.binding;
  }
  const owner = req.user._id;
  await Client.init();
  const client = { ...data, _id: "mcpc_" + access.nonce(), owner, origin, binding, generation: access.nonce() };
  await access.receipt(req, "register", client, "admit", "verified");
  try {
    await Client.create(client);
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, "mcp.stale");
    throw err;
  }
  if (data.tool === facebook.tool && !(await facebook.permittedNow(req.user, client))) {
    await Client.deleteOne({ _id: client._id, owner });
    throw new AppError(409, "mcp.stale");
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
  if (forget && client.tool === facebook.tool) await facebookInbox.cancel({ client: id });
  if (forget) await botFor(client.tool)?.settings.cancel({ client: id });
  // Revocation must remain effective even if the log writer is down.
  await access.receipt(req, forget ? "remove" : "revoke", client, "allow", "manual");
  await Flow.deleteMany({ client: id, generation: client.generation });
  return { id };
}

async function owned(req) {
  const id = req.params.id;
  if (!access.isClient(id)) throw new AppError(404, "errors.not_found");
  const client = await Client.findOne({ _id: id, owner: req.user._id }).select("+binding +bindings").lean();
  if (!client) throw new AppError(404, "errors.not_found");
  return client;
}

async function setDuration(req) {
  access.requireGrant(req.user);
  access.requireGrant(req.user, "system.write");
  const client = await owned(req);
  const { durationHours, revision } = parse(
    z.strictObject({
      durationHours: sessions.options.durationHours.removeDefault(),
      revision: z.string().regex(/^[a-f0-9]{64}$/)
    }),
    req.body
  );
  if (client.paused || revision !== access.hash(client.generation) || (client.durationHours ?? 8) === durationHours)
    throw new AppError(409, "mcp.stale");
  const prior = { client: client._id, generation: client.generation };
  await access.receipt(req, "duration", client, "admit", "reconnect", {
    durationHours,
    previousHours: client.durationHours ?? 8
  });
  // Clear every outstanding credential atomically. Never extend a live grant.
  const result = await Client.updateOne(
    { _id: client._id, owner: req.user._id, generation: client.generation, paused: { $ne: true } },
    { $set: { durationHours, generation: access.nonce() }, $unset: { grant: 1, sessions: 1 } }
  );
  if (!result.matchedCount) throw new AppError(409, "mcp.stale");
  access.changed(client.owner);
  if (client.tool === facebook.tool) await facebookInbox.cancel(prior);
  await Promise.all([Flow.deleteMany(prior), botFor(client.tool)?.settings.cancel(prior)]);
  return { id: client._id, durationHours };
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
    { $unset: { grant: 1, sessions: 1 }, $set: { paused, generation: access.nonce() } },
    { returnDocument: "before" }
  ).lean();
  if (!previous) throw new AppError(409, "mcp.stale");
  access.changed(previous.owner);
  if (paused && previous.tool === facebook.tool)
    await facebookInbox.cancel({ client: previous._id, generation: previous.generation });
  if (paused) await botFor(previous.tool)?.settings.cancel({ client: previous._id, generation: previous.generation });
  if (paused) await access.receipt(req, "pause", previous, "allow", "manual");
  await Flow.deleteMany({ client: previous._id, generation: previous.generation });
  return { id: previous._id, paused };
}

module.exports = { overview, register, remove, toggle, view, validRedirect, owned, setPaused, setDuration };
