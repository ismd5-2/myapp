"use strict";
// Node.js 22+. Supply your existing OAuth token manager and MCP client.
// callTool returns structuredContent and throws on protocol or tool errors.
// handle must persist its result and deduplicate by messageRef before returning.
const { setTimeout: delay } = require("node:timers/promises");

async function watchZaloGroups({
  kind = "group",
  origin,
  getAccessToken,
  callTool,
  handle,
  signal = new AbortController().signal
}) {
  const url = new URL("/mcp/zalo/events/wait", origin);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Expected a trusted HTTPS origin");
  if (!["group", "private"].includes(kind)) throw new Error("Invalid conversation kind");
  if (kind === "private") url.searchParams.set("kind", kind);
  let cursor = null;
  let refresh = false;
  let reconcileAt = Date.now() + 30 * 60000;
  while (!signal.aborted) {
    if (Date.now() >= reconcileAt) {
      cursor = null;
      reconcileAt = Date.now() + 30 * 60000;
    }
    if (cursor) url.searchParams.set("cursor", cursor);
    else url.searchParams.delete("cursor");
    const token = await getAccessToken({ refresh });
    let response, page;
    try {
      response = await fetch(url, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(35000)])
      });
      if (response.ok) page = await response.json();
      else await response.body?.cancel();
    } catch {
      if (signal.aborted) return;
      await delay(3000, undefined, { signal });
      refresh = false;
      continue;
    }
    if (response.status === 409) return; // Another process has taken over.
    if (response.status === 401 && !refresh) {
      refresh = true;
      continue;
    }
    refresh = false;
    if (response.status === 429 || response.status >= 500) {
      const seconds = Number(response.headers.get("retry-after")) || 5;
      await delay(Math.max(1, seconds) * 1000, undefined, { signal });
      continue;
    }
    if (!response.ok) throw new Error("Zalo wait failed (HTTP " + response.status + ")");
    if (page.reason === "cursor_expired") {
      cursor = null;
      continue;
    }
    if (!page.nextCursor) throw new Error("Check conversation read access");
    if (!page.events.length) {
      cursor = page.nextCursor;
      continue;
    }
    // Wait and list pages can differ in size. Read from the OLD cursor.
    // On a restart the unacknowledged inbox itself is the recovery log.
    const result = await callTool("zalo_" + kind + "_messages_list", { cursor, onlyUnacknowledged: true });
    if (result.reason === "cursor_expired") {
      cursor = null;
      continue;
    }
    for (const message of result.messages) await handle(message);
    if (result.messages.length) {
      const messageRefs = result.messages.map(message => message.messageRef);
      const ack = await callTool("zalo_" + kind + "_messages_ack", { messageRefs });
      if (ack.rejected.length || ack.acknowledged.length !== messageRefs.length) throw new Error("Incomplete ACK");
    }
    cursor = result.nextCursor;
  }
}

module.exports = { watchZaloGroups };
