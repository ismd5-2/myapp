"use strict";

// GET/HEAD page-navigation metadata only. API/resource transports keep their existing contracts.
const RESOURCE_PATH =
  /^\/(?:api|uploads|storage|js|css|media|plugins|assets|custom|pwa|download|export|\.well-known)(?:\/|$)/i;
const RESOURCE_FILE = /\.[a-z0-9]{1,16}$/i;
const TARGET = "#kt_app_content_container";

function pathname(req) {
  return String(req.originalUrl || (req.baseUrl || "") + (req.path || "") || "/").split("?")[0];
}
function isPage(req) {
  const path = pathname(req);
  return (
    ["GET", "HEAD"].includes(req.method) &&
    !RESOURCE_PATH.test(path) &&
    !RESOURCE_FILE.test(path) &&
    !/^\/share\/url(?:\/|$)/.test(path)
  );
}
function isRequest(req) {
  return isPage(req) && req.get?.("X-Requested-Page") === "ajax";
}
function encoded(value, max = 4096) {
  // Replace lone UTF-16 surrogates and truncate by Unicode code point, never mid-pair.
  const text = Buffer.from(String(value || ""), "utf8")
    .toString("utf8")
    .replace(/[\r\n\0]/g, " ");
  return encodeURIComponent(Array.from(text).slice(0, max).join(""));
}
function localUrl(req) {
  const value = String(req.originalUrl || "/");
  return value.startsWith("/") && !value.startsWith("//") && !/[\\\r\n\0]/.test(value) ? value : "/";
}
function metadata(req, res, mode, layout = "none") {
  if (!isRequest(req)) return;
  res.set({
    "X-App-Page-Version": "1",
    "X-App-Page-Mode": mode,
    "X-App-Layout": layout
  });
  const url = encoded(localUrl(req), Infinity);
  if (url.length <= 4096) res.set("X-App-Page-URL", url);
  else res.removeHeader("X-App-Page-URL");
  if (mode !== "fragment") {
    res.removeHeader("X-App-Fragment-Target");
    res.removeHeader("X-App-Page-Title");
  }
}
function prepare(req, res) {
  if (!isPage(req)) return;
  res.vary("X-Requested-Page");
  res.vary("X-App-From-Layout");
  res.vary("X-App-From-Scope");
  if (!isRequest(req)) return;
  res.set("Cache-Control", "private, no-store");
  metadata(req, res, "native");
}
function middleware(req, res, next) {
  // Default before auth/setup/maintenance/error guards; only a completed renderer can promote to fragment.
  if (isRequest(req)) prepare(req, res);
  next();
}
function fragment(req, res, allow = true, layout = "metronic") {
  // Preserve legacy helper behavior for API/resources/non-GET actions; none is enrolled in page navigation.
  if (!isPage(req)) return allow && req.get?.("X-Requested-Page") === "ajax";
  prepare(req, res);
  if (!allow || !isRequest(req)) return false;
  if (!["protected", "profile", "appearance"].includes(res.get("X-App-CSP-Scope"))) return false;
  const fromLayout = req.get("X-App-From-Layout");
  const fromScope = req.get("X-App-From-Scope");
  if (fromLayout != null && fromLayout !== layout) return false;
  if (fromScope != null && fromScope !== res.get("X-App-CSP-Scope")) return false;
  return true;
}
function isDocument(html) {
  // Check beyond leading comments/XML declarations too; conservative native fallback is safe.
  return typeof html === "string" && /<!doctype\s+html\b|<html(?:\s|>)/i.test(html);
}
function sendHtml(req, res, html, { partial = false, layout = "metronic", title } = {}) {
  if (!isPage(req)) {
    if (partial && typeof title === "string") res.set("X-App-Page-Title", encoded(title, 180));
    return res.send(html);
  }
  prepare(req, res);
  if (isRequest(req)) {
    const type = res.get("Content-Type");
    if (
      res.statusCode === 200 &&
      partial &&
      (isDocument(html) || res.get("Content-Disposition") || (type && !/^text\/html(?:;|$)/i.test(type)))
    ) {
      metadata(req, res, "native", "standalone");
      // Legacy clients also inspect status: never return a disguised full document as a 200 fragment.
      return res.status(409).type("html").send("");
    }
    if (res.statusCode === 200) {
      metadata(req, res, partial ? "fragment" : "document", layout);
      if (partial) {
        res.set("X-App-Fragment-Target", TARGET);
        res.set("X-App-Page-Title", encoded(title, 180));
      }
    }
  }
  if (!res.get("Content-Type")) res.type("html");
  return res.send(html);
}
module.exports = { isRequest, encoded, fragment, sendHtml, middleware };
