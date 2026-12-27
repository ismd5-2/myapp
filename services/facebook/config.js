"use strict";
const { createHash } = require("node:crypto");
const permissions = require("../adminPermissions");
const tool = "facebook_messages_list";
const channels = ["page", "personal"];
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
      FB_PAGE_ACCESS_TOKEN: token,
      FB_PAGE_APP_SECRET: key,
      FB_PAGE_VERIFY_TOKEN: verify
    } = env;
    if (!numeric(account) || ![token, key, verify].every(secret) || new Set([token, key, verify]).size !== 3)
      return null;
    return { owner, channel, account, token, key, verify };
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
function available(user) {
  if (user?.role !== "admin" || !permissions.can(user, "mcp.write") || !permissions.can(user, "system.write"))
    return [];
  return channels.filter(channel => config(channel)?.owner === String(user._id));
}
function binding(client) {
  const cfg = config(client.facebookChannel);
  const destination = client.facebookNotify ? receiver(client.redirectUri)?.url.href : null;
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
      client.facebookReply === true
    )
  );
}
function authorized(user, client) {
  return (
    !!client.binding &&
    !!client.operationsRevision &&
    String(client.owner) === String(user._id) &&
    available(user).includes(client.facebookChannel) &&
    binding(client) === client.binding
  );
}
module.exports = { tool, channels, numeric, hash, config, receiver, available, binding, authorized };
