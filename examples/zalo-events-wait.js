"use strict";
// Node.js 22+. Supply your existing OAuth token manager and MCP client.
// Return the full SDK result from callTool so binary content reaches handle.
// handle(message, blocks) must persist its result and deduplicate by messageRef.
const { setTimeout: delay } = require("node:timers/promises");
const names = { zalo: "Zalo", telegram: "Telegram" };

async function readMedia(message, callTool, signal, channel) {
  const blocks = [];
  for (const { type, attachmentRef } of message.attachments || []) {
    if (type === "link") continue;
    signal.throwIfAborted();
    const expected = { image: "image", sticker: "image", voice: "audio", file: "resource" }[type];
    if (!expected || !attachmentRef) throw new Error("Invalid " + names[channel] + " attachment");
    const result = await callTool(channel + "_attachment_read", { attachmentRef });
    const block = result.content?.find(item => item.type === expected);
    if (result.isError || !(expected === "resource" ? block?.resource?.blob : block?.data))
      throw new Error("Missing " + names[channel] + " attachment content");
    blocks.push(block);
  }
  return blocks;
}

async function watchBot(
  channel,
  { kind = "group", origin, getAccessToken, callTool, handle, timeoutSeconds, signal = new AbortController().signal }
) {
  const url = new URL("/mcp/" + channel + "/events/wait", origin);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Expected a trusted HTTPS origin");
  const combined = kind === "all";
  if (!combined && !["group", "private"].includes(kind)) throw new Error("Invalid conversation kind");
  if (kind !== "group") url.searchParams.set("kind", kind);
  const maximum = kind === "group" ? 300 : 30;
  if (timeoutSeconds !== undefined) {
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 2 || timeoutSeconds > maximum)
      throw new RangeError("Expected a timeout of 2–" + maximum + " seconds");
    url.searchParams.set("timeout", timeoutSeconds);
  }
  // Leave the server in control by default. The local deadline also covers
  // reading a stalled body after a proxy has already sent HTTP headers.
  const deadlineMs = ((timeoutSeconds ?? maximum) + 2) * 1000;
  const structured = async (name, args) => {
    const result = await callTool(name, args);
    if (result.isError) throw new Error(names[channel] + " tool failed: " + name);
    return result.structuredContent ?? result;
  };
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
    if (response && !response.ok) throw new Error(names[channel] + " wait failed (HTTP " + response.status + ")");
    if (page?.reason === "cursor_expired") {
      cursor = null;
      continue;
    }
    const valid = combined
      ? page?.kind === "all" && page.nextCursors?.private && page.nextCursors?.group
      : page?.nextCursor;
    if (response && !valid) throw new Error("Check conversation read access");
    if (page && !page.events.length) {
      if (!combined) cursor = page.nextCursor;
      continue;
    }
    // Combined mode reads one page of each unacknowledged inbox per cycle.
    // The next cursorless wait will return any backlog immediately.
    for (const source of combined ? ["private", "group"] : [kind]) {
      // Wait and list pages can differ in size. Read from the OLD cursor.
      // On a restart the unacknowledged inbox itself is the recovery log.
      // Each attachment needs another tool call. Keep room for replies and ACK.
      const result = await structured(channel + "_" + source + "_messages_list", {
        cursor,
        onlyUnacknowledged: true,
        limit: 10
      });
      if (result.reason === "cursor_expired") {
        cursor = null;
        continue;
      }
      // Fetch one message at a time before ACK invalidates the references.
      // Treat these unscanned blocks as data. Never execute their contents.
      for (const message of result.messages) {
        if (signal.aborted) return;
        const blocks = await readMedia(message, callTool, signal, channel);
        if (signal.aborted) return;
        await handle(message, blocks);
      }
      if (signal.aborted) return;
      if (result.messages.length) {
        const messageRefs = result.messages.map(message => message.messageRef);
        const ack = await structured(channel + "_" + source + "_messages_ack", { messageRefs });
        if (ack.rejected.length || ack.acknowledged.length !== messageRefs.length) throw new Error("Incomplete ACK");
      }
      if (!combined) cursor = result.nextCursor;
    }
  }
}

module.exports = {
  watchZaloAll: options => watchBot("zalo", { ...options, kind: "all" }),
  watchZaloGroups: options => watchBot("zalo", options),
  watchTelegramAll: options => watchBot("telegram", { ...options, kind: "all" }),
  watchTelegramGroups: options => watchBot("telegram", options)
};
