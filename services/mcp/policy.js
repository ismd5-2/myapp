"use strict";
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { Policy, Client } = require("../../models/Mcp");
const User = require("../../models/User");
const Session = require("../../models/AuthSession");
const Device = require("../../models/AdminTrustedDevice");
const account = require("../accountControl");
const permissions = require("../adminPermissions");
const audit = require("../audit");
const catalog = require("./catalog");
const sessions = require("./sessions");
const inboxHealth = require("../zaloBot/inboxHealth");
const logger = require("../logger");
const AppError = require("../appError");
const nonce = () => randomBytes(32).toString("base64url");
const hash = value => createHash("sha256").update(value).digest("hex");
const clientRef = id => hash(id).slice(0, 16);
// Registrations created before configurable quotas keep their original limit.
const limitFor = client =>
  client.perMinute == null
    ? 30
    : Number.isInteger(client.perMinute) && client.perMinute > 0
      ? Math.min(30, client.perMinute)
      : 1;
const isClient = value => typeof value === "string" && /^mcpc_[\w-]{43}$/.test(value);
const key = "mcp";
const scoped = (user, grant = "mcp.write") => permissions.can(user, grant);
function requireGrant(user, grant) {
  if (!scoped(user, grant)) throw new AppError(403, "errors.forbidden");
}
function origin() {
  const value = require("../loginMethodsSettings").origin();
  const u = new URL(value);
  if (u.protocol !== "https:" && !["127.0.0.1", "[::1]", "localhost"].includes(u.hostname))
    throw new AppError(400, "login_methods.origin_invalid");
  return value;
}
async function policy() {
  const p = await Policy.findById(key).lean();
  return {
    enabled: !p?.halted && p?.enabled === true,
    revision: p?.revision || "off",
    halted: p?.halted === true,
    emergencyEpoch: p?.emergencyEpoch || "initial",
    operations: !p?.halted && p?.operations === true,
    actions: p?.operations && !p.halted ? p.actions || {} : {},
    operationsRevision: p?.operationsRevision || "off"
  };
}
async function receipt(req, action, client, decision, reason, extra = {}) {
  // Never forward the caller's headers, query, arguments, state, callback,
  // untrusted request identifiers, task text, diagnostics or provider errors.
  const user = client?.owner || req.user?._id;
  const ref = client ? clientRef(client._id) : "";
  const actor = { id: req.mcpRequestId || (req.mcpRequestId = randomUUID()), user: user ? { _id: user } : null };
  await audit.record(
    actor,
    {
      action: "mcp." + action,
      resource: "mcp",
      target: ref,
      metadata: { decision, reason, tool: client?.tool, ...extra }
    },
    { strict: true }
  );
}
function changed(owner) {
  const realtime = require("../realtime");
  if (owner) realtime.emitLocalUser(String(owner), "mcp:changed", {});
  else realtime.emitLocalPermission("mcp.read", "mcp:changed", {});
}
async function principal(client, grant, { issuing = false } = {}) {
  if (client.paused || !grant?.session || !grant.device) return null;
  const background = sessions.background(client) && grant.background === true && !!grant.ref;
  const independent = background && grant.independent === true && !!grant.familyKey;
  if (grant.independent && !independent) return null;
  // Verify both the current session and the trusted device at initial exchange.
  // Only a newly consented grant may subsequently outlive the approving device.
  const identity = await actor(client.owner, grant, !issuing && background, !issuing && independent);
  if (
    !identity ||
    (background && !scoped(identity.user, "system.write")) ||
    !(await catalog.authorized(identity.user, client))
  )
    return null;
  const { user, device, session } = identity;
  const bound = independent
    ? Infinity
    : background
      ? device.expiresAt.getTime()
      : Math.min(session.expiresAt.getTime(), device.expiresAt.getTime());
  return { user, until: Math.min(client.validUntil?.getTime() ?? Infinity, bound) };
}
async function actor(owner, grant, detached, independent = false) {
  if (!owner || !grant?.device || (!detached && !grant.session)) return null;
  const active = { user: owner, revokedAt: null, expiresAt: { $gt: new Date() } };
  const [session, device, user] = await Promise.all([
    detached
      ? null
      : Session.findOne({
          ...active,
          _id: grant.session,
          adminDevice: grant.device,
          adminTrustVersion: grant.trustVersion
        })
          .select("expiresAt")
          .lean(),
    independent
      ? null
      : Device.findOne({ ...active, _id: grant.device, verificationVersion: 1 })
          .select("expiresAt")
          .lean(),
    User.findById(owner)
      .select("role permissions active status archivedAt accountControl emailVerification +activeSessionId")
      .lean()
  ]);
  if (!user || (!detached && !session) || (!independent && !device)) return null;
  if (
    !detached &&
    require("../sessionPolicy").singleSession() &&
    user.activeSessionId &&
    String(user.activeSessionId) !== String(grant.session)
  )
    return null;
  try {
    account.assertAccess(user);
  } catch {
    return null;
  }
  return { user, device, session };
}
async function adminActor(req) {
  const identity = await actor(
    req.user._id,
    {
      session: req.authSessionId,
      device: req.adminActionContext?.device,
      trustVersion: req.adminActionContext?.version ?? 0
    },
    false
  );
  return identity?.user || null;
}
async function backgroundActor(owner, device) {
  return (await actor(owner, { device }, true))?.user || null;
}
function usable(client, p) {
  if (
    client.tool === "bundle" &&
    client.tools?.some(t => require("./observations").tools[t]?.advanced) &&
    !client.operationsRevision
  )
    return false;
  if (
    require("./requests").has(client.tool) &&
    (!client.operationsRevision || !client.actionRevision || client.actionRevision !== p.actions?.[client.tool])
  )
    return false;
  return (
    !p.halted && (!client.operationsRevision || (p.operations && p.operationsRevision === client.operationsRevision))
  );
}
async function current(client, revision) {
  const p = await policy();
  return (
    usable(client, p) &&
    require("./limits").live(client) &&
    !client.paused &&
    p.enabled &&
    p.revision === revision &&
    client.origin === origin()
  );
}
async function disconnect(filter) {
  const generation = nonce();
  const previous = await Client.findOneAndUpdate(
    filter,
    { $unset: { grant: 1, sessions: 1 }, $set: { generation } },
    { returnDocument: "before" }
  ).lean();
  const channel = inboxHealth.channelFor(previous?.tool);
  if (channel)
    await inboxHealth
      .revoked(previous._id, generation, channel)
      .catch(() => logger.warn(channel + ".inbox.alert_failed"));
  if (previous?.tool === "facebook_messages_list")
    await require("../facebook/inbox").cancel({ client: previous._id, generation: previous.generation });
  if (previous?.tool === "zalo_group_send") {
    const prior = { client: previous._id, generation: previous.generation };
    await require("../zaloBot/outbox").cancel(prior);
    await require("../zaloBot/inbox").cancel(prior);
  }
  if (previous?.tool === "telegram_group_send") {
    const prior = { client: previous._id, generation: previous.generation };
    await require("../zaloBot/outbox").telegram.cancel(prior);
    await require("../zaloBot/inbox").telegram.cancel(prior);
  }
  return previous;
}
module.exports = {
  nonce,
  hash,
  clientRef,
  limitFor,
  isClient,
  key,
  scoped,
  requireGrant,
  origin,
  policy,
  receipt,
  changed,
  principal,
  backgroundActor,
  adminActor,
  usable,
  current,
  disconnect
};
