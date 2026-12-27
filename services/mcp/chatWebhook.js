"use strict";
const { createHmac } = require("node:crypto");
const { isIP } = require("node:net");
const { hostName } = require("../egress/policy");
const { day, check } = require("../zaloBot/common");
const at = [0, 30, 120, 600, 3600, 10800, 28800, 72000];
function endpoint(value, redirect) {
  const url = new URL(value);
  check(
    url.protocol === "https:" &&
      url.href === value &&
      !url.username &&
      !url.password &&
      !url.port &&
      !/[?#\\]/.test(value) &&
      !isIP(url.hostname) &&
      hostName(url.hostname) &&
      url.href !== redirect &&
      !/\/oauth(?:\/|$)/i.test(decodeURIComponent(url.pathname)),
    "invalid",
    400
  );
  return url;
}
function packet(event, key, now = Date.now()) {
  const body = Buffer.from(JSON.stringify(event));
  const stamp = String(Math.floor(now / 1000));
  const signature = createHmac("sha256", key)
    .update(stamp + ".")
    .update(body)
    .digest("hex");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "Content-Length": body.length,
      "X-QuangIT-Event-Id": event.eventId,
      "X-QuangIT-Timestamp": stamp,
      "X-QuangIT-Signature": "sha256=" + signature
    }
  };
}
function outcome(row, result, now = Date.now()) {
  const { status, retryAfter } = result;
  if (result.cancelled) return { state: "cancelled" };
  const statusCode = status || null;
  if (status >= 200 && status < 300) return { state: "delivered", statusCode };
  if ((!status || [408, 429].includes(status) || status >= 500) && row.attempts < at.length) {
    const wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - now) || 0;
    const offset = at[row.attempts] * 1000;
    const next =
      Math.max(now + wait, now + 15000, row.createdAt.getTime() + offset) +
      Math.floor(Math.random() * Math.min(offset / 10, 60000));
    if (next < row.createdAt.getTime() + day) return { state: "queued", statusCode, nextAt: new Date(next) };
  }
  return { state: "failed", statusCode };
}
module.exports = { at, endpoint, packet, outcome };
