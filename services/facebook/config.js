"use strict";
const { createHash } = require("node:crypto");
const { z } = require("zod");
const { bridgeBinary } = require("./bridgeBinary");
const permissions = require("../adminPermissions");
const tool = "facebook_messages_list";
const channels = ["page", "personal"];
const goDiagnostic = z.strictObject({
  phase: z.enum([
    "init",
    "contract",
    "client",
    "messengerConnect",
    "messengerReady",
    "e2eeConnect",
    "e2eeReady",
    "listener"
  ]),
  code: z.enum([
    "auth_failed",
    "checkpoint_required",
    "config_invalid",
    "device_state_invalid",
    "device_state_lost",
    "network_disconnected",
    "connection_failed",
    "protocol_error",
    "auth_required",
    "configuration",
    "network",
    "protocol",
    "retry_disabled",
    "retry_exhausted",
    "cancelled",
    "stopped",
    "file_missing",
    "access_denied",
    "timeout",
    "io_error",
    "unknown"
  ])
});
// Admin receives a closed set of diagnostic codes, never SDK exceptions or provider responses.
const connectionIssues = Object.freeze([
  "auth",
  "identity",
  "session",
  "network",
  "limited",
  "provider",
  "binary",
  "device",
  "goInit",
  "goAuth",
  "goMessenger",
  "goTimeout",
  "e2ee",
  "messenger",
  "timeout",
  "offline",
  "worker",
  "permission"
]);
const slotPattern = /^(page|personal)(?:-[\w-]{24})?$/;
const kind = key => typeof key === "string" && slotPattern.exec(key)?.[1];
const numeric = value => typeof value === "string" && /^[1-9]\d{0,24}$/.test(value);
const secret = value => typeof value === "string" && /^[!-~]{32,4096}$/.test(value);
const hash = (...args) => createHash("sha256").update(JSON.stringify(args)).digest("hex");
const { endpoint } = require("../mcp/chatWebhook");
function receiver(redirect, env = process.env) {
  const key = env.FB_MCP_EVENT_SECRET;
  if (
    !secret(key) ||
    [
      env.FB_PERSONAL_BRIDGE_SECRET,
      env.FB_PAGE_APP_SECRET,
      env.FB_PAGE_ACCESS_TOKEN,
      env.FB_PAGE_VERIFY_TOKEN
    ].includes(key)
  )
    return null;
  try {
    return { url: endpoint(env.FB_MCP_EVENT_URL, redirect), key };
  } catch {
    return null;
  }
}
function config(channel, env = process.env) {
  const owner = env.FB_MESSENGER_OWNER_ID;
  if (!/^[a-f0-9]{24}$/.test(owner || "")) return null;
  if (channel === "page") {
    const {
      FB_PAGE_ID: account,
      FB_PAGE_APP_ID: appId,
      FB_PAGE_ACCESS_TOKEN: token,
      FB_PAGE_APP_SECRET: key,
      FB_PAGE_VERIFY_TOKEN: verify
    } = env;
    if (!numeric(account) || ![token, key, verify].every(secret) || new Set([token, key, verify]).size !== 3)
      return null;
    if (appId && !numeric(appId)) return null;
    return { owner, channel, account, token, key, verify, ...(appId && { appId }) };
  }
  if (channel === "personal") {
    const { FB_PERSONAL_ID: account, FB_PERSONAL_BRIDGE_SECRET: key } = env;
    if (
      numeric(account) &&
      secret(key) &&
      ![env.FB_PAGE_APP_SECRET, env.FB_PAGE_ACCESS_TOKEN, env.FB_PAGE_VERIFY_TOKEN].includes(key)
    )
      return { owner, channel, account, key };
  }
  return null;
}
function eligible(user) {
  return (
    user?.role === "admin" && !!user._id && permissions.can(user, "mcp.write") && permissions.can(user, "system.write")
  );
}
function available(user) {
  if (!eligible(user)) return [];
  return channels.filter(channel => config(channel)?.owner === String(user._id));
}
function binding(client, cfg = fromEnv(client.facebookChannel)) {
  if (client.facebookRecent && (cfg?.channel !== "personal" || !cfg.session)) return null;
  const media = client.facebookAttachments === true || client.facebookPhotos === true;
  if (media && (cfg?.channel !== "page" || (client.facebookPhotos && !client.facebookReply))) return null;
  const destination = client.facebookNotify ? cfg?.notify?.url.href : null;
  if (destination && destination === client.redirectUri) return null;
  if (client.facebookNotify && !destination) return null;
  return (
    cfg &&
    hash(
      "facebook-v1",
      cfg.owner,
      cfg.channel,
      cfg.account,
      destination,
      client.facebookAck === true,
      client.facebookReply === true,
      ...(cfg.version ? [cfg.version] : []),
      // Keep the original hash for existing text-only grants.
      ...(media ? ["media-v1", client.facebookAttachments === true, client.facebookPhotos === true] : []),
      ...(client.facebookConversations ? ["conversations"] : []),
      ...(client.facebookRecent ? ["recent"] : []),
      ...(client.facebookFeatures?.length ? ["fb-agent-v2", client.facebookFeatures] : [])
    )
  );
}
function fromEnv(channel, env = process.env) {
  const cfg = config(channel, env);
  return cfg && { ...cfg, notify: receiver(undefined, env) };
}
function authorized(user, client, cfg = fromEnv(client.facebookChannel)) {
  return (
    eligible(user) &&
    !!client.binding &&
    !!client.operationsRevision &&
    String(client.owner) === String(user._id) &&
    cfg?.owner === String(user._id) &&
    (cfg.slot || cfg.channel) === client.facebookChannel &&
    binding(client, cfg) === client.binding
  );
}
const e2eeAvailable = () => !!bridgeBinary();
const allowedPeer = (session, peer, account) =>
  numeric(peer) && peer !== account && (session.allPeers === true || session.peers.includes(peer));
module.exports = {
  connectionIssues,
  goDiagnostic,
  e2eeAvailable,
  allowedPeer,
  eligible,
  fromEnv,
  secret,
  tool,
  channels,
  numeric,
  kind,
  slotPattern,
  hash,
  config,
  receiver,
  available,
  binding,
  authorized
};
