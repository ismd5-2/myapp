"use strict";
const { message } = require("../zaloBot/common");
function safeIncoming(value) {
  if (typeof value !== "string") return null;
  const normalized = value
    .normalize("NFKC")
    .replace(/\u200d/g, "")
    .trim();
  if (
    !message.safeParse(normalized).success ||
    /(?:^|\s)\/[a-z]|(?:^|\D)\d{4,8}(?!\d)|[a-f0-9]{24,}|[A-Za-z0-9_-]{32,}|\b(?:cccd|cmnd|passport|pin|cvv|passcode|authorization|cookie|session)\b/iu.test(
      normalized
    )
  )
    return null;
  return normalized
    .replace(/(?:\+?\d[\s.()\-]*){7,}/gu, "[redacted] ")
    .replace(/[^\s@]+@[^\s@]+/gu, "[redacted]")
    .trim();
}
module.exports = { safeIncoming, blocks: Symbol("MCP content") };
