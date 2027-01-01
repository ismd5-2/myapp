"use strict";
const { check } = require("../zaloBot/common");
const { safeIncoming } = require("../mcp/chatText");
const transport = require("../egress/transport");

// Never follow paging.next. Meta can include credentials and arbitrary URL parameters there.
function nextPage(result, visited) {
  if (!result.paging?.next) return null;
  const after = result.paging.cursors?.after;
  check(
    typeof after === "string" && after.length > 0 && after.length <= 4096 && !visited.has(after),
    "apiPageError",
    502
  );
  visited.add(after);
  return after;
}

function reader(cfg, guard) {
  const signal = AbortSignal.timeout(10000);
  return async function get(path, params, after) {
    const url = new URL("https://graph.facebook.com/v27.0/" + path);
    url.search = new URLSearchParams(params);
    if (after) url.searchParams.set("after", after);
    const agent = await transport.agent("facebook", true, signal);
    check(await guard(), "stale");
    signal.throwIfAborted();
    const response = await transport.fetchJSON(
      url,
      { method: "GET", signal, headers: { Authorization: "Bearer " + cfg.token } },
      agent
    );
    check(![401, 403].includes(response.status), "unavailable", 403);
    const result = await response.json();
    const code = result?.error?.code;
    // Meta also reports revoked tokens and missing permissions in HTTP 400 responses.
    check(![10, 102, 190].includes(code) && !(code >= 200 && code < 300), "unavailable", 403);
    // Some Page conversations permit enumeration of IDs beyond the detailed message window.
    if (code === 100 && path.endsWith("/messages") && params.fields !== "id,created_time")
      return get(path, { ...params, fields: "id,created_time" }, after);
    check(response.ok && result && !result.error, "apiPageError", 502);
    return result;
  };
}

async function inspect(cfg, method, guard) {
  const get = reader(cfg, guard);
  const counts = method === "getPageInbox";
  const fields = counts ? "id,unread_message_count,unseen_message_count" : "id,name";
  const profile = await get("me", { fields });
  check(profile.id === cfg.account, "apiPageError", 502);
  if (counts) {
    const count = n => (Number.isSafeInteger(n) && n >= 0 ? n : null);
    return { unread: count(profile.unread_message_count), unseen: count(profile.unseen_message_count) };
  }
  if (method === "getPage") return { name: safeIncoming(profile.name)?.slice(0, 100) || null, matches: true };
  check(cfg.appId, "apiPageAppRequired", 400);
  const visited = new Set();
  let after,
    applications = 0;
  do {
    const result = await get(cfg.account + "/subscribed_apps", { fields: "id,subscribed_fields", limit: 50 }, after);
    check(Array.isArray(result.data), "apiPageError", 502);
    applications += result.data.length;
    const app = result.data.find(item => item?.id === cfg.appId);
    if (app) {
      const fields = Array.isArray(app.subscribed_fields) ? app.subscribed_fields : [];
      const messages = fields.includes("messages");
      return {
        applications,
        appMatched: true,
        messages,
        echoes: fields.includes("message_echoes"),
        more: !!result.paging?.next,
        verified: messages
      };
    }
    after = nextPage(result, visited);
  } while (after);
  return { applications, appMatched: false, messages: false, echoes: false, more: false, verified: false };
}

module.exports = { inspect, reader, nextPage };
