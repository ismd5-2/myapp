"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const i18n = require("./i18n");
const AppError = require("./appError");
const adminPermissions = require("./adminPermissions");
const adminAssets = require("./adminBrowserAssets");

const root = path.resolve(__dirname, "../public");
const sources = new Map();
const fallbackSecret = crypto.randomBytes(32).toString("hex");
const secret = () =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET || fallbackSecret)
    .update("frontend-i18n:v1")
    .digest("hex");
const marker = /<script\b[^>]*\bdata-core-i18n\b[^>]*>[\s\S]*?<\/script>/gi;
// Fragments retain these shell scripts from the original document.
const shell = [
  "/js/scripts.js",
  "/js/ui-feedback.js",
  "/js/ui-components.js",
  "/js/ui-forms.js",
  "/js/ui-clipboard.js",
  "/js/ui-media.js",
  "/js/ui-editors.js",
  "/js/ui-user.js",
  "/js/mobile-shell.js",
  "/js/passkeys.js",
  "/js/recent-auth.js",
  "/js/pwa.js"
];
const signedInShell = ["/js/mobile-dashboard.js", "/js/global-search.js", "/js/notifications.js", "/js/addon-menu.js"];
function asset(value) {
  try {
    const name = new URL(value, "https://local.invalid").pathname;
    if (name.startsWith(adminAssets.prefix + "/js/") && adminAssets.lookup(name.slice(adminAssets.prefix.length + 1)))
      return name;
    return /^\/js\/[a-z0-9-]+\.js$/i.test(name) && name !== "/js/i18n.js" ? name : null;
  } catch {
    return null;
  }
}
function readSource(name) {
  if (!sources.has(name)) {
    const file = name.startsWith(adminAssets.prefix + "/")
      ? path.join(adminAssets.directory, name.slice(adminAssets.prefix.length + 1))
      : path.join(root, name);
    sources.set(name, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
  }
  return sources.get(name);
}
function references(source) {
  const literals = [...source.matchAll(/(["'])((?:\\[^\r\n]|(?!\1)[^\\\r\n])*)\1/g)].map(match => match[2]);
  const prefixes = [
    ...[...source.matchAll(/App\.t\(\x60([a-zA-Z0-9_.]+)\$\{/g)].map(match => match[1]),
    ...[...source.matchAll(/App\.t\(\[["']([a-zA-Z0-9_]+)["']\s*,/g)].map(match => match[1] + ".")
  ];
  return { literals, prefixes };
}
function select(files, inline = []) {
  const keys = new Set(inline);
  const known = new Set([...i18n.flattenKeys(i18n.baseDictionary("vi")), ...i18n.customKeys().map(row => row.key)]);
  const pending = [...files],
    visited = new Set();
  while (pending.length) {
    const name = asset(pending.pop());
    if (!name || visited.has(name)) continue;
    visited.add(name);
    let source = readSource(name);
    // This registry lists globally mounted scripts, not lazy dependencies.
    source = source.replace(/const GLOBAL_SCRIPT_PATHS = \[[\s\S]*?\];/, "");
    const { literals, prefixes } = references(source);
    for (const value of literals) {
      if (known.has(value)) keys.add(value);
      const dependency = asset(value);
      if (dependency) pending.push(dependency);
    }
    for (const prefix of prefixes) for (const key of known) if (key.startsWith(prefix)) keys.add(key);
  }
  return [...keys].filter(key => known.has(key)).sort();
}
function identity(user) {
  return String(user?._id || user?.id || "guest");
}
function finalize(html, req, { partial = false } = {}) {
  if (typeof html !== "string") return html;
  const hasMarker = /\bdata-core-i18n\b/.test(html);
  const files = new Set();
  const inline = new Set();
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bdata-core-i18n\b/.test(match[1])) continue;
    const src = match[1].match(/\bsrc=["']([^"']+)["']/i);
    const name = src && asset(src[1]);
    if (name && (!name.startsWith(adminAssets.prefix + "/") || adminPermissions.any(req.user))) files.add(name);
    if (!src && !/\btype=["']application\/json["']/i.test(match[1])) {
      const found = references(match[2]);
      for (const key of found.literals) inline.add(key);
      for (const key of i18n.flattenKeys(i18n.baseDictionary("vi")))
        if (found.prefixes.some(prefix => key.startsWith(prefix))) inline.add(key);
    }
  }
  if (!hasMarker && !files.size && !partial) return html;
  if (partial) {
    for (const file of shell) files.add(file);
    if (req.user && req.user.accountControl?.forcePasswordChange !== true)
      for (const file of signedInShell) files.add(file);
  }
  // Only keys present in the catalog may enter a signed scope.
  const known = new Set([...i18n.flattenKeys(i18n.baseDictionary("vi")), ...i18n.customKeys().map(row => row.key)]);
  const addon = String(req.originalUrl || "").match(/^\/addons\/([a-z0-9-]+)(?:[/?]|$)/i);
  if (addon) {
    const prefix = addon[1].toLowerCase().replace(/-/g, "_") + ".";
    for (const key of known) if (key.startsWith(prefix)) inline.add(key);
  }
  const scopeData = {
    files: [...files].sort(),
    inline: [...inline].filter(key => known.has(key)).sort(),
    admin: /^\/admin(?:[/?]|$)/i.test(req.originalUrl || "")
  };
  const scope = jwt.sign(scopeData, secret(), {
    algorithm: "HS256",
    audience: "frontend-i18n",
    subject: identity(req.user),
    expiresIn: "24h"
  });
  const bundle = {
    lang: req.lang || "vi",
    scope,
    messages: i18n.bundle(req.lang || "vi", select(scopeData.files, scopeData.inline))
  };
  const json = JSON.stringify(bundle)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const payload = '<script type="application/json" data-core-i18n>' + json + "</script>";
  let inserted = false;
  const result = html.replace(marker, () => {
    if (inserted) return "";
    inserted = true;
    return payload;
  });
  if (inserted) return result;
  // Full documents must keep the doctype before any element (standards mode).
  if (!partial) {
    if (/<head\b[^>]*>/i.test(result)) return result.replace(/<head\b[^>]*>/i, head => head + payload);
    const doctype = result.match(/^\s*<!doctype\s+html[^>]*>/i);
    if (doctype) return doctype[0] + payload + result.slice(doctype[0].length);
  }
  return payload + result;
}
function refresh(req) {
  try {
    if (typeof req.query?.scope !== "string" || req.query.scope.length > 24000) throw new Error("scope");
    const scope = jwt.verify(req.query.scope, secret(), {
      algorithms: ["HS256"],
      audience: "frontend-i18n",
      subject: identity(req.user)
    });
    if (!Array.isArray(scope.files) || !Array.isArray(scope.inline)) throw new Error("scope");
    if (scope.admin && !adminPermissions.any(req.user)) throw new Error("scope");
    return {
      lang: req.lang,
      scope: req.query.scope,
      messages: i18n.bundle(req.lang, select(scope.files, scope.inline))
    };
  } catch {
    throw new AppError(403, "errors.forbidden");
  }
}
module.exports = { finalize, refresh, select };
