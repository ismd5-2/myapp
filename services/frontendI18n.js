"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const i18n = require("./i18n");
const localeStore = require("./localeStore");
const AppError = require("./appError");
const adminPermissions = require("./adminPermissions");
const adminAssets = require("./adminBrowserAssets");

const { parents } = require("./languageTags");
const baseKeys = [...i18n.flattenKeys(i18n.baseDictionary("vi"))];
const knownKeys = () => new Set([...baseKeys, ...i18n.customKeys().map(row => row.key)]);
const adminEntry = adminAssets.prefix + "/js/admin-access.js";
const root = path.resolve(__dirname, "../public");
const sources = new Map();
const localeRevisions = new WeakMap();
const fallbackSecret = crypto.randomBytes(32).toString("hex");
const secret = () =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET || fallbackSecret)
    .update("frontend-i18n:v1")
    .digest("hex");
const legacy = /<script\b[^>]*\b(?:data-core-i18n|data-addon-i18n-json)\b[^>]*>[\s\S]*?<\/script>/gi;
const injected = /<(script|span)\b[^>]*\bdata-app-i18n-(?:boot|scope)\b[^>]*><\/\1>/gi;
const runtime = /<script\b[^>]*\bsrc=["']\/js\/i18n\.js(?:\?[^"']*)?["'][^>]*>/i;
// Fragments retain these shell scripts from the original document.
const shell = [
  "/js/scripts.js",
  "/js/cookie-consent.js",
  "/js/ui-feedback.js",
  "/js/ui-components.js",
  "/js/ui-forms.js",
  "/js/ui-otp.js",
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
function sourceReferences(name) {
  if (!sources.has(name)) {
    const file = name.startsWith(adminAssets.prefix + "/")
      ? path.join(adminAssets.directory, name.slice(adminAssets.prefix.length + 1))
      : path.join(root, name);
    // Cache only static source references. Custom keys and access are resolved for each request.
    const source = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    // This registry lists globally mounted scripts, not lazy dependencies.
    const { literals, prefixes } = references(source.replace(/const GLOBAL_SCRIPT_PATHS = \[[\s\S]*?\];/, ""));
    const unique = [...new Set(literals)];
    sources.set(name, {
      literals: unique,
      prefixes: [...new Set(prefixes)],
      dependencies: unique.map(asset).filter(Boolean)
    });
  }
  return sources.get(name);
}
function references(source) {
  const literals = [...source.matchAll(/(["'])((?:\\[^\r\n]|(?!\1)[^\\\r\n])*)\1/g)].map(match => match[2]);
  const prefixes = [
    ...[...source.matchAll(/(?:App\.t|translated)\(["\x27\x60]([a-zA-Z0-9_.]+\.)["\x27\x60]\s*\+/g)].map(
      match => match[1]
    ),
    ...[...source.matchAll(/App\.t\(\x60([a-zA-Z0-9_.]+)\$\{/g)].map(match => match[1]),
    ...[...source.matchAll(/App\.t\(\[["']([a-zA-Z0-9_]+)["']\s*,/g)].map(match => match[1] + ".")
  ];
  return { literals, prefixes };
}
function select(files, inline = [], addonScripts = [], modular = files.includes(adminEntry)) {
  const keys = new Set(inline);
  const known = knownKeys();
  const pending = [...files],
    visited = new Set();
  while (pending.length) {
    const name = asset(pending.pop());
    if (!name || visited.has(name)) continue;
    visited.add(name);
    const { literals, prefixes, dependencies } = sourceReferences(name);
    for (const value of literals) if (known.has(value)) keys.add(value);
    for (const dependency of dependencies) {
      // Dashboard scripts loaded by loadScript receive their own authorized bundle.
      // Studio still creates some script elements directly.
      if (
        modular &&
        dependency.startsWith(adminAssets.prefix + "/") &&
        name !== adminEntry &&
        !(/\/(document-studio|error-pages)\.js$/.test(name) && dependency.endsWith("/document-studio-tools.js")) &&
        !(name.endsWith("/document-studio-tools.js") && dependency.endsWith("/layout-studio-pro.js"))
      )
        continue;
      pending.push(dependency);
    }
    for (const prefix of prefixes) for (const key of known) if (key.startsWith(prefix)) keys.add(key);
  }
  for (const script of addonScripts) {
    const { literals, prefixes } = references(script);
    for (const key of literals) if (known.has(key)) keys.add(key);
    for (const prefix of prefixes) for (const key of known) if (key.startsWith(prefix)) keys.add(key);
  }
  return [...keys].filter(key => known.has(key)).sort();
}
function identity(user) {
  return String(user?._id || user?.id || "guest");
}
function localeRevision(lang) {
  const state = localeStore.read();
  let map = localeRevisions.get(state);
  if (!map) localeRevisions.set(state, (map = new Map()));
  if (!map.has(lang)) {
    const layers = [...new Set([...parents(lang), "vi", "en"])].map(code => {
      const row = state.languages[code];
      return [row?.deleted, row?.messages, row?.customMessages];
    });
    map.set(
      lang,
      crypto
        .createHash("sha256")
        .update(JSON.stringify([layers, state.keys, i18n.languages(state).map(({ code, name }) => [code, name])]))
        .digest("base64url")
    );
  }
  return map.get(lang);
}
function finalize(html, req, { partial = false } = {}) {
  if (typeof html !== "string") return html;
  let result = html.replace(legacy, "").replace(injected, "");
  const hasLegacy = html !== result;
  if (!partial && i18n.direction(req.lang) === "rtl") {
    result = result.replace(/^(\s*(?:<!doctype\s+html[^>]*>\s*)?<html\b)(?![^>]*\bdir=)/i, '$1 dir="rtl"');
  }
  const files = new Set();
  const inline = new Set();
  const nativeFiles = new Set();
  const native = req.frontendI18nNative;
  for (const match of result.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = match[1].match(/\bsrc=["']([^"']+)["']/i);
    const name = src && asset(src[1]);
    if (name && (!name.startsWith(adminAssets.prefix + "/") || adminPermissions.any(req.user))) files.add(name);
    if (src && native) {
      const prefix = "/api/addons/" + native.id + "/assets/";
      const pathname = src[1].split("?")[0];
      if (pathname.startsWith(prefix) && native.assets.includes(pathname.slice(prefix.length)))
        nativeFiles.add(pathname.slice(prefix.length));
    }
    if (!src && !/\btype=["']application\/json["']/i.test(match[1])) {
      const found = references(match[2]);
      for (const key of found.literals) inline.add(key);
      for (const key of baseKeys) if (found.prefixes.some(prefix => key.startsWith(prefix))) inline.add(key);
    }
  }
  if (!hasLegacy && !files.size && !partial && !runtime.test(result) && !nativeFiles.size) return result;
  if (partial) {
    for (const file of shell) files.add(file);
    if (req.user && req.user.accountControl?.forcePasswordChange !== true)
      for (const file of signedInShell) files.add(file);
  }
  // Only keys present in the catalog may enter a signed scope.
  const known = knownKeys();
  const addon = String(req.originalUrl || "").match(/^\/addons\/([a-z0-9-]+)(?:[/?]|$)/i);
  if (addon) {
    const prefix = addon[1].toLowerCase().replace(/-/g, "_") + ".";
    for (const key of known)
      if (key.startsWith(prefix) || (req.user && key.startsWith("table_controls."))) inline.add(key);
  }
  const scopeData = {
    lang: req.lang || "vi",
    revision: localeRevision(req.lang || "vi"),
    addon: req.frontendI18nAddon,
    native: nativeFiles.size ? { id: native.id, digest: native.digest, files: [...nativeFiles].sort() } : undefined,
    files: [...files].sort(),
    inline: [...inline].filter(key => known.has(key)).sort(),
    admin:
      /^\/admin(?:[/?]|$)/i.test(req.originalUrl || "") ||
      [...files].some(file => file.startsWith(adminAssets.prefix + "/"))
  };
  const subject = identity(req.user);
  const grants = scopeData.admin ? require("./permissionEngine").effective(req.user)?.grants : undefined;
  const cacheKey = crypto
    .createHash("sha256")
    .update(JSON.stringify([process.env.RELEASE_SHA, subject, req.user?.role, grants, scopeData]))
    .digest("base64url");
  const scope = jwt.sign({ ...scopeData, cacheKey }, secret(), {
    algorithm: "HS256",
    audience: "frontend-i18n",
    subject,
    expiresIn: "24h"
  });
  if (partial)
    return `<span hidden data-app-i18n-scope="${scope}" data-app-i18n-revision="${cacheKey}"></span>` + result;
  const payload = '<script data-app-i18n-boot src="/api/system/translations.js?scope=' + scope + '"></script>';
  // Load before the i18n runtime and keep full documents in standards mode.
  if (runtime.test(result))
    return result.replace(runtime, tag => payload + tag.replace(/\/js\/i18n\.js(?:\?[^"']*)?/, "/js/i18n.js?v=4"));
  if (/<head\b[^>]*>/i.test(result)) return result.replace(/<head\b[^>]*>/i, head => head + payload);
  const doctype = result.match(/^\s*<!doctype\s+html[^>]*>/i);
  if (doctype) return doctype[0] + payload + result.slice(doctype[0].length);
  return payload + result;
}

async function refresh(req, moduleFile) {
  const token = req.query?.scope;
  let scope;
  try {
    if (typeof token !== "string" || token.length > 24000) throw new Error("scope");
    scope = jwt.verify(token, secret(), {
      algorithms: ["HS256"],
      audience: "frontend-i18n",
      subject: identity(req.user)
    });
    if (!Array.isArray(scope.files) || !Array.isArray(scope.inline)) throw new Error("scope");
    if (scope.admin && !adminPermissions.any(req.user)) throw new Error("scope");
  } catch {
    throw new AppError(403, "errors.forbidden");
  }
  const lang = i18n.normalize(scope.lang || req.lang);
  const modular = scope.admin && scope.files.includes(adminEntry);
  if (moduleFile) {
    if (!modular || !moduleFile.startsWith(adminAssets.prefix + "/js/") || asset(moduleFile) !== moduleFile)
      throw new AppError(403, "errors.forbidden");
    return { lang, messages: i18n.bundle(lang, select([moduleFile], [], [], true)) };
  }
  const addonScripts = [];
  let addons;
  if (scope.addon || scope.native) {
    const manager = require("./addons/manager");
    const ref = scope.addon || scope.native;
    const doc = await manager.get(ref.id);
    if (!doc.enabled || doc.digest !== ref.digest || doc.health?.status === "quarantined")
      throw new AppError(404, "addons.not_found");
    if (scope.addon) {
      if (!manager.allowed(doc, req.user)) throw new AppError(403, "errors.forbidden");
      await require("./commerceAccess").enforce(doc._id, req.user);
      await require("./addons/replicas").ensure(doc);
      addons = { [doc._id]: await require("./addons/i18n").bundle(doc, lang) };
    }
    if (scope.native) {
      for (const file of scope.native.files) {
        const buffer = await require("./addons/native").asset(doc, file, req.user);
        addonScripts.push(buffer.toString("utf8"));
      }
    }
  }
  return {
    lang,
    scope: token,
    modular: modular || undefined,
    direction: i18n.direction(lang),
    languages: modular ? i18n.languages().map(({ code, name }) => ({ code, name })) : undefined,
    cacheKey: scope.revision === localeRevision(lang) ? scope.cacheKey : undefined,
    messages: i18n.bundle(lang, select(scope.files, scope.inline, addonScripts)),
    addons
  };
}

function bootstrap(bundle) {
  return (
    "window.__appI18nBootstrap = " +
    JSON.stringify(bundle)
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029") +
    ";\n"
  );
}

module.exports = { finalize, refresh, select, bootstrap };
