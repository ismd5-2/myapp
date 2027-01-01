"use strict";

// A path such as /a/..//host becomes a network-path reference after URL normalization.
module.exports = function safeLoginRedirect(value, fallback = "/") {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value))
    return fallback;
  const url = new URL(value, "https://login.invalid");
  if (url.pathname.startsWith("//") || /^\/(?:auth\/)?login\/?$/i.test(url.pathname)) return fallback;
  return url.pathname + url.search + url.hash;
};
