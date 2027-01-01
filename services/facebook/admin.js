"use strict";
const { randomBytes } = require("node:crypto");
const { z } = require("zod");
const { Setup } = require("../../models/Facebook");
const { Client } = require("../../models/Mcp");
const access = require("../mcp/policy");
const { eligible, channels, tool, numeric, secret, fromEnv, slotPattern, kind, e2eeAvailable } = require("./config");
const accounts = require("./accounts");
const inbox = require("./inbox");
const signIn = require("./signIn");
const { wrap, id, alias } = require("../zaloBot/common");
const AppError = require("../appError");
const { catalog } = require("./catalog");
const key = z.string().refine(secret);
const common = {
  account: z.string().refine(numeric),
  label: alias.optional(),
  notify: z.strictObject({ url: z.string().max(1024), key }).optional()
};
const personalOptions = {
  label: common.label,
  notify: common.notify,
  e2ee: z.boolean().optional(),
  monitor: z.boolean().optional(),
  allPeers: z.boolean().optional(),
  peers: z.array(z.string().refine(numeric)).max(100).default([])
};
const cookieInput = z
  .string()
  .max(8192)
  .regex(/^[ -~]+$/);
const schema = {
  page: z.strictObject({
    ...common,
    appId: z.string().refine(numeric).optional(),
    token: key,
    appSecret: key,
    verify: key
  }),
  personal: z.union([
    z.strictObject({ ...common, bridgeSecret: key }),
    z.strictObject({ ...common, ...personalOptions, session: cookieInput })
  ])
};
const command = z.strictObject({
  channel: z.enum(channels),
  slot: z.string().regex(slotPattern).optional(),
  revision: z.string().max(64),
  action: z.enum(["save", "remove", "add", "start", "stop", "check", "audience", "monitor", "renew"]),
  values: z.unknown().optional()
});
const stale = () => {
  throw new AppError(409, "mcp.stale");
};
const invalid = () => {
  throw new AppError(400, "mcp.facebookInvalid");
};
function sessionCookie(data) {
  const parts = data.session
    .split(";")
    .map(v => v.trim())
    .filter(Boolean);
  const required = data.e2ee ? ["c_user", "xs", "datr", "fr"] : ["c_user", "xs"];
  const selected = new Map();
  for (const part of parts) {
    const match = /^([a-zA-Z0-9_.-]+)=([!-~]*)$/.exec(part);
    if (!match) invalid();
    const [, name, value] = match;
    if (!required.includes(name)) continue;
    if (!value || selected.has(name) || /[,"\\]/.test(value)) invalid();
    selected.set(name, value);
  }
  if (data.e2ee && (!e2eeAvailable() || selected.size !== required.length))
    throw new AppError(400, "mcp.fbE2eeCookies");
  if (selected.size !== required.length || selected.get("c_user") !== data.account) invalid();
  const cookie = required.map(name => name + "=" + selected.get(name)).join("; ");
  if (cookie.length > 8192) invalid();
  return cookie;
}
function credentials(channel, slot, values, row, owner) {
  const parsed = schema[channel].safeParse(values);
  if (!parsed.success) invalid();
  const data = parsed.data;
  let session;
  if (data.session) {
    const cookie = sessionCookie(data);
    if (
      (data.allPeers && data.peers.length > 0) ||
      data.peers.includes(data.account) ||
      new Set(data.peers).size !== data.peers.length
    )
      invalid();
    if (accounts.stored(row, slot) && accounts.resolve(row, slot)?.account !== data.account)
      throw new AppError(400, "mcp.fbIdMismatch");
    session = { cookie, allPeers: data.allPeers === true, peers: data.peers, e2ee: !!data.e2ee };
  }
  const fields =
    channel === "page"
      ? {
          FB_PAGE_ID: data.account,
          FB_PAGE_APP_ID: data.appId,
          FB_PAGE_APP_SECRET: data.appSecret,
          FB_PAGE_ACCESS_TOKEN: data.token,
          FB_PAGE_VERIFY_TOKEN: data.verify
        }
      : {
          FB_PERSONAL_ID: data.account,
          FB_PERSONAL_BRIDGE_SECRET: data.bridgeSecret || randomBytes(32).toString("hex")
        };
  if (data.notify) Object.assign(fields, { FB_MCP_EVENT_URL: data.notify.url, FB_MCP_EVENT_SECRET: data.notify.key });
  const cfg = fromEnv(channel, { ...fields, FB_MESSENGER_OWNER_ID: owner });
  if (!cfg || (data.notify && !cfg.notify)) invalid();
  const secrets = c => [c.token, c.key, c.verify, c.notify?.key].filter(Boolean);
  for (const name of accounts.slots(row)) {
    if (name === slot) continue;
    const other = accounts.resolve(row, name);
    if (!other) continue;
    if (other.channel === channel && other.account === data.account) throw new AppError(409, "mcp.fbDuplicate");
    // Multiple Pages of one Meta app share its App Secret and may share its verification token.
    const sharedApp = channel === "page" && other.channel === "page" && cfg.key === other.key;
    for (const k of secrets(cfg)) {
      if (sharedApp && (k === cfg.key || (k === cfg.verify && k === other.verify))) continue;
      if (secrets(other).includes(k)) invalid();
    }
  }
  const version = id();
  return {
    version,
    savedAt: new Date(),
    ...(session && data.monitor !== undefined ? { monitor: data.monitor } : {}),
    sealed: wrap({ scope: row._id, owner, channel: slot, version, fields, session, label: data.label })
  };
}
async function verifiedSession(req, command, owner, saved, cfg, signal) {
  const { revision, slot, action, values } = command;
  const renewing = action === "renew";
  if (saved?.run) stale();
  if (renewing && (!slot || !cfg?.session)) invalid();
  if ((renewing ? cfg.session.e2ee : values?.e2ee) && !e2eeAvailable() && values?.method !== "cancel")
    throw new AppError(400, "mcp.fbE2eeCookies");
  await access.receipt(req, "facebook_login", null, "admit", "personal");
  let result;
  try {
    if (renewing && values?.session !== undefined) {
      const parsed = z.strictObject({ session: cookieInput }).safeParse(values);
      if (!parsed.success) invalid();
      const cookie = sessionCookie({ account: cfg.account, session: parsed.data.session, e2ee: cfg.session.e2ee });
      const issue = await signIn.check(cfg.account, cookie, signal);
      if (issue) throw signIn.failure(issue);
      result = { values: { account: cfg.account, session: cookie } };
    } else {
      result = await signIn.login({
        owner,
        session: req.authSessionId,
        device: req.adminActionContext.device,
        action,
        revision,
        slot,
        account: cfg?.account,
        e2ee: renewing ? cfg.session.e2ee : undefined,
        values,
        options: renewing ? {} : personalOptions,
        signal
      });
    }
  } catch (error) {
    await access.receipt(req, "facebook_login", null, "deny", "personal");
    throw error instanceof AppError ? error : new AppError(503, "mcp.fbIssue_worker");
  }
  if (!result.values) return result;
  const actor = await access.adminActor(req);
  if (signal.aborted || !eligible(actor) || String(actor._id) !== owner || accounts.external())
    throw new AppError(403, "errors.forbidden");
  if (action === "save" && (await Client.exists({ tool, facebookChannel: slot || "personal" })))
    throw new AppError(409, "mcp.facebookLinked");
  return result;
}

async function manage(req, loginSignal) {
  const user = await access.adminActor(req);
  if (!eligible(user) || accounts.external()) throw new AppError(403, "errors.forbidden");
  const parsed = command.safeParse(req.body);
  if (!parsed.success) invalid();
  const { channel, action, revision, values, slot: chosen } = parsed.data;
  const row = await accounts.read(),
    owner = String(user._id);
  if (row.host || (row.owner && row.owner !== owner)) throw new AppError(403, "errors.forbidden");
  if (row.revision !== revision) stale();
  const adding = action === "add",
    remove = action === "remove",
    save = action === "save" || adding;
  if (chosen && (adding || kind(chosen) !== channel)) invalid();
  const slot = adding && row[channel] ? channel + "-" + id() : chosen || channel;
  const saved = accounts.stored(row, slot),
    prefix = accounts.path(slot);
  if (loginSignal && (channel !== "personal" || (!save && action !== "renew"))) invalid();
  if (!loginSignal && action === "renew") invalid();
  if (!saved && (!save || chosen)) invalid();
  if (!save && !["audience", "monitor", "renew"].includes(action) && values !== undefined) invalid();
  if (!saved && accounts.slots(row).filter(k => kind(k) === channel && accounts.stored(row, k)).length >= 12)
    throw new AppError(409, "mcp.fbLimit");
  const client = await Client.findOne({ tool, facebookChannel: slot }).select("owner").lean();
  if (client && String(client.owner) !== owner) stale();
  if (client && (save || action === "audience")) throw new AppError(409, "mcp.facebookLinked");
  const $set = { revision: id(), owner },
    $unset = {};
  if (loginSignal) {
    const cfg = saved && accounts.resolve(row, slot);
    const result = await verifiedSession(req, parsed.data, owner, saved, cfg, loginSignal);
    if (!result.values) return result;
    if (action === "renew") {
      const cookie = sessionCookie({ ...result.values, account: cfg.account, e2ee: cfg.session.e2ee });
      $set[prefix] = accounts.renew(saved, cookie);
    } else {
      $set[prefix] = credentials(channel, slot, result.values, row, owner);
    }
    $set[prefix].sessionCheckedAt = new Date();
  } else if (remove) {
    $unset[prefix] = 1;
    if (!accounts.slots(row).some(c => c !== slot && accounts.stored(row, c))) {
      delete $set.owner;
      $unset.owner = 1;
    }
  } else if (action === "monitor") {
    if (channel !== "personal" || !accounts.resolve(row, slot)?.session || typeof values !== "boolean") invalid();
    $set[prefix + ".monitor"] = values;
    $unset[prefix + ".sessionTicket"] = 1;
    $unset[prefix + ".sessionNextAt"] = 1;
  } else if (action === "audience") {
    if (saved.run) stale();
    if (channel !== "personal" || !accounts.resolve(row, slot)?.session || typeof values !== "boolean") invalid();
    $set[prefix] = accounts.audience(saved, values);
  } else if (save) {
    if (saved?.run) stale();
    $set[prefix] = credentials(channel, slot, values, row, owner);
  } else {
    if (channel !== "personal" || !accounts.resolve(row, slot)?.session) invalid();
    const change = (name, value) => {
      $set[prefix + "." + name] = value;
    };
    $unset[prefix + ".connectionIssue"] = 1;
    $unset[prefix + ".goDiagnostic"] = 1;
    $unset[prefix + ".sessionTicket"] = 1;
    if (action === "stop") {
      change("state", "stopped");
      for (const name of ["lease", "until", "run", "probe"]) $unset[prefix + "." + name] = 1;
    } else if (saved.run) {
      if (action !== "check" || saved.probe) stale();
      change("state", "checking");
    } else {
      change("state", action === "check" ? "checking" : "starting");
      change("run", id());
      change("probe", action === "check");
    }
  }
  if (!loginSignal) await access.receipt(req, "facebook_" + action, null, "admit", channel);
  try {
    const result = await Setup.updateOne({ _id: row._id, revision }, { $set, $unset }, { upsert: revision === "new" });
    if (!result.matchedCount && !result.upsertedCount) stale();
  } catch (error) {
    if (error.code === 11000) stale();
    if (error instanceof AppError) throw error;
    throw new AppError(503, "mcp.failed");
  }
  accounts.wake();
  if (remove) {
    const previous = accounts.valid(row, channel).find(c => (c.slot || channel) === slot);
    if (previous) await require("./agentPolicy").expire(previous);
  }
  if (remove && client) {
    await Client.deleteOne({ _id: client._id, owner, tool, facebookChannel: slot });
    await inbox.cancel({ client: client._id });
  }
  access.changed(owner);
  await access.receipt(req, loginSignal ? "facebook_login" : "facebook_" + action, null, "allow", channel);
  return { channel, slot, configured: !remove };
}
async function overview(req) {
  access.requireGrant(req.user, "mcp.read");
  const setup = await accounts.overview(req.user);
  if (!setup) throw new AppError(403, "errors.forbidden");
  const policy = await access.policy();
  const clients = await Client.find({ owner: req.user._id, tool }).select("name facebookChannel -_id").lean();
  let origin = null;
  try {
    origin = access.origin();
  } catch {
    /* A broken public URL must not disable stop or removal. */
  }
  return {
    setup,
    clients,
    origin,
    enabled: policy.enabled && policy.operations,
    e2eeAvailable: e2eeAvailable(),
    catalog: setup.channels.some(c => c.managed) ? catalog : []
  };
}
module.exports = { manage, overview };
