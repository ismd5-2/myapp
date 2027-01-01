"use strict";
// Node.js 22+. Supply your existing OAuth token manager and MCP client.
// Return the full SDK result from callTool so binary content reaches handle.
// handle(message, blocks) must persist its result and deduplicate by messageRef.
const { listener } = require("./inbox-listener");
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

async function watchBot(channel, options) {
  const { kind = "group", handle, timeoutSeconds } = options;
  const agent = listener(channel, kind, options);
  const { url, signal } = agent;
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
  const completed = new Set();
  let cursor = null;
  async function processPage(stop) {
    const callTool = (name, args) => agent.safeCall(() => options.callTool(name, args, stop), stop);
    const structured = async (name, args) => {
      const result = await callTool(name, args);
      if (result.isError) throw new Error(names[channel] + " tool failed: " + name);
      return result.structuredContent ?? result;
    };
    // Wait and list pages can differ in size. Read from the OLD cursor.
    for (const source of combined ? ["private", "group"] : [kind]) {
      const result = await structured(channel + "_" + source + "_messages_list", {
        cursor,
        onlyUnacknowledged: true,
        limit: 10
      });
      if (result.reason === "cursor_expired") {
        cursor = null;
        continue;
      }
      const messageRefs = [];
      for (const message of result.messages) {
        stop.throwIfAborted();
        if (!completed.has(message.messageRef)) {
          const blocks = await readMedia(message, callTool, stop, channel);
          stop.throwIfAborted();
          await handle(message, blocks, stop);
          stop.throwIfAborted();
          completed.add(message.messageRef);
        }
        if (!messageRefs.includes(message.messageRef)) messageRefs.push(message.messageRef);
      }
      stop.throwIfAborted();
      if (messageRefs.length) {
        const ack = await structured(channel + "_" + source + "_messages_ack", { messageRefs });
        stop.throwIfAborted();
        if (ack.rejected.length || messageRefs.some(ref => !ack.acknowledged.includes(ref)))
          throw new Error("Incomplete ACK");
        // Keep a bounded replay window for late duplicate signals.
        while (completed.size > 1000) completed.delete(completed.values().next().value);
      }
      if (!combined) cursor = result.nextCursor;
    }
  }

  let reconcileAt = Date.now() + 30 * 60000;
  while (!signal.aborted) {
    if (Date.now() >= reconcileAt) {
      cursor = null;
      reconcileAt = Date.now() + 30 * 60000;
    }
    if (cursor) url.searchParams.set("cursor", cursor);
    else url.searchParams.delete("cursor");
    const { status, page, stopped, timedOut, interrupted } = await agent.wait(deadlineMs, true);
    if (stopped || signal.aborted || status === 409) return;
    if (!timedOut && status !== 200) throw new Error(names[channel] + " wait failed (HTTP " + status + ")");
    if (interrupted) cursor = null;
    if (page?.reason === "cursor_expired") {
      cursor = null;
      continue;
    }
    const valid = combined
      ? page?.kind === "all" && page.nextCursors?.private && page.nextCursors?.group
      : page?.nextCursor;
    if (!timedOut && !valid) throw new Error("Check conversation read access");
    if (!interrupted && page && !page.events.length) {
      if (!combined) cursor = page.nextCursor;
      continue;
    }
    try {
      await agent.processPage(processPage);
    } catch (error) {
      if (signal.aborted) return;
      if (!error.retryable) throw error;
      await agent.retry(error, error.retryAfter);
    }
  }
}

module.exports = {
  watchZaloAll: options => watchBot("zalo", { ...options, kind: "all" }),
  watchZaloGroups: options => watchBot("zalo", options),
  watchTelegramAll: options => watchBot("telegram", { ...options, kind: "all" }),
  watchTelegramGroups: options => watchBot("telegram", options)
};
