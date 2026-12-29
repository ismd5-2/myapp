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
  timeoutSeconds,
  signal = new AbortController().signal
}) {
  const url = new URL("/mcp/zalo/events/wait", origin);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Expected a trusted HTTPS origin");
  if (!["group", "private"].includes(kind)) throw new Error("Invalid conversation kind");
  if (kind === "private") url.searchParams.set("kind", kind);
  const maximum = kind === "private" ? 30 : 300;
  if (timeoutSeconds !== undefined) {
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 2 || timeoutSeconds > maximum)
      throw new RangeError("Expected a timeout of 2–" + maximum + " seconds");
    url.searchParams.set("timeout", timeoutSeconds);
  }
  // Leave the server in control by default. The local deadline also covers
  // reading a stalled body after a proxy has already sent HTTP headers.
  const deadlineMs = ((timeoutSeconds ?? maximum) + 2) * 1000;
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
    const deadline = AbortSignal.timeout(deadlineMs);
    try {
      response = await fetch(url, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.any([signal, deadline])
      });
      if (response.ok) page = await response.json();
      else await response.body?.cancel();
    } catch {
      if (signal.aborted) return;
      if (!deadline.aborted) {
        await delay(3000, undefined, { signal });
        refresh = false;
        continue;
      }
      // If wait is unreachable, reconcile once from the last safe cursor.
      response = null;
    }
    if (signal.aborted || response?.status === 409) return; // Another process has taken over.
    if (response?.status === 401 && !refresh) {
      refresh = true;
      continue;
    }
    refresh = false;
    if (response?.status === 429 || response?.status >= 500) {
      const seconds = Number(response.headers.get("retry-after")) || 5;
      await delay(Math.max(1, seconds) * 1000, undefined, { signal });
      continue;
    }
    if (response && !response.ok) throw new Error("Zalo wait failed (HTTP " + response.status + ")");
    if (page?.reason === "cursor_expired") {
      cursor = null;
      continue;
    }
    if (response && !page?.nextCursor) throw new Error("Check conversation read access");
    if (page && !page.events.length) {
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
    // Pass the complete authorized payload to the agent. No second list or
    // preview call is needed here. Sending still follows the server policy.
    for (const message of result.messages) {
      if (signal.aborted) return;
      await handle(message);
    }
    if (result.messages.length) {
      const messageRefs = result.messages.map(message => message.messageRef);
      const ack = await callTool("zalo_" + kind + "_messages_ack", { messageRefs });
      if (ack.rejected.length || ack.acknowledged.length !== messageRefs.length) throw new Error("Incomplete ACK");
    }
    cursor = result.nextCursor;
  }
}

module.exports = { watchZaloGroups };
