"use strict";
const api = require("../zaloBot/provider").telegram;
const { account } = require("./ownership");
const { roles, tokenFor } = require("./roleState");
const { unwrap, validation } = require("../zaloBot/common");
const { check } = validation("telegram");
const addonUpdates = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "callback_query",
  "my_chat_member",
  "chat_member",
  "chat_join_request"
];
function destination(s, role) {
  const base = s.origin;
  check(/^https:\/\//.test(base), "origin");
  if (role === "none") return { role, url: "", updates: [] };
  if (role === "core") {
    check(s.core?.origin === base, "origin");
    const updates = ["message", "my_chat_member"];
    if (s.core.purpose === "storefront") updates.push("callback_query", "pre_checkout_query");
    return {
      role,
      url: base + "/api/integrations/telegram-bot/webhook/" + s.core._id,
      secret: unwrap(s.core.hook),
      updates
    };
  }
  if (role === "addon")
    return { role, url: base + "/share/telegram-bot/webhook", secret: s.addon.secret, updates: addonUpdates };
  check(role === "login" && s.login.secret, "roleSecret");
  return {
    role,
    url: base + "/api/integrations/telegram/webhook/" + encodeURIComponent(s.login.secret),
    secret: s.login.secret,
    updates: ["message"]
  };
}
function locate(s, key, info) {
  if (!info.url) return destination(s, "none");
  for (const r of roles(s, key)) {
    if (r === "login" && !s.login.secret) continue;
    const d = destination(s, r);
    if (info.url === d.url) return { ...d, updates: info.allowed_updates || [], connections: info.max_connections };
  }
  return { role: "foreign" };
}
async function call(token, method, fields = {}) {
  const r = await api.call(token, method, fields);
  check(!r.error && r.result != null, r.error === "401" ? "badToken" : "apiResponse", 502);
  return r.result;
}
async function read(token) {
  const info = await call(token, "getWebhookInfo");
  check(typeof info.url === "string" && Number.isSafeInteger(info.pending_update_count), "apiResponse", 502);
  return info;
}
async function inspect(s, key) {
  const list = roles(s, key);
  const token = tokenFor(s, list[0]);
  check(
    list.every(r => tokenFor(s, r) === token),
    "roleRotation"
  );
  const who = await call(token, "getMe");
  check(
    who?.is_bot === true &&
      Number.isSafeInteger(who.id) &&
      account(String(who.id)) === key &&
      /^[a-zA-Z0-9_]{3,32}$/.test(who.username),
    "badToken"
  );
  const info = await read(token);
  const route = locate(s, key, info);
  return { who, token, route, pending: info.pending_update_count, custom: !!info.has_custom_certificate };
}
function same(info, route) {
  if (info.url !== route.url) return false;
  if (!route.url) return true;
  const actual = info.allowed_updates || [];
  return actual.length === route.updates.length && route.updates.every(k => actual.includes(k));
}
async function move(token, from, to) {
  const seen = await read(token);
  check(!seen.has_custom_certificate && !seen.pending_update_count, "roleBusy");
  check(same(seen, from), "stale");
  if (from.url === to.url && same(seen, to)) return;
  if (!to.url) check((await call(token, "deleteWebhook", { drop_pending_updates: false })) === true, "apiResponse");
  else {
    check(/^[a-zA-Z0-9_-]{1,256}$/.test(to.secret || ""), "roleSecret");
    const fields = { url: to.url, secret_token: to.secret, allowed_updates: to.updates, drop_pending_updates: false };
    if (to.connections) fields.max_connections = to.connections;
    check((await call(token, "setWebhook", fields)) === true, "apiResponse");
  }
  check(same(await read(token), to), "apiResponse", 502);
}
async function undo(token, from, to) {
  const current = await read(token);
  if (same(current, from)) return;
  check(same(current, to), "roleForeign");
  await move(token, to, from);
}
module.exports = { destination, inspect, move, undo, same, locate };
