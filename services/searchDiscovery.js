/**
 * Zero-config catalog: derive searchable destinations from existing SSR links,
 * page GET routes and the Admin UI's own navigation and tab definitions.
 * No separate search registry or manual reindex step.
 */
const fs = require("node:fs");
const path = require("node:path");
const adminNavigation = require("../admin-assets/js/admin-navigation");
const permissions = require("./permissionEngine");

const ROOT = path.resolve(__dirname, "..");
const THEME = path.join(ROOT, "views/themes/default");
const ADMIN_SCRIPT = path.join(ROOT, "admin-assets/js/admin.js");
const PAGE_ROUTES = path.join(ROOT, "routers/pages.js");
const registeredAdminViews = new Set(adminNavigation.entries.map(item => item.id));
const REFRESH_MS = 30_000;
let snapshot = null;
let nextRefresh = 0;

function read(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function walk(directory, output = []) {
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file, output);
    else if (entry.isFile() && entry.name.endsWith(".ejs")) output.push(file);
  }
  return output;
}

// Return a balanced JS object body; no evaluation of application source.
function objectBody(source, variable) {
  const match = new RegExp("const\\s+" + variable + "\\s*=\\s*\\{").exec(source);
  if (!match) return "";
  const start = match.index + match[0].length;
  let depth = 1;
  let quote = "";
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) return source.slice(start, i);
  }
  return "";
}

function pairs(source) {
  return [...source.matchAll(/(?:^|[,\n])\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*:\s*["']([^"']+)["']/g)].map(match => [
    match[1] || match[2] || match[3],
    match[4]
  ]);
}

function allowedPages() {
  const routes = read(PAGE_ROUTES);
  const result = new Set(["/addons", "/addons/manage"]);
  for (const match of routes.matchAll(/router\.get\(\s*["'](\/[^"']*)["']/g)) {
    if (!match[1].includes(":") && !match[1].includes("*")) result.add(match[1]);
  }
  return result;
}

function validHref(href) {
  if (!href || !href.startsWith("/") || href.startsWith("//") || /[\\\x00-\x20\x7f<>]/.test(href)) return false;
  if (href.length > 180 || href.includes("<%") || /[&#]/.test(href)) return false;
  const pathname = href.split(/[?#]/, 1)[0];
  if (/^\/(?:api|auth|login|register|forgot-password|reset-password|verify-email)(?:\/|$)/.test(pathname)) return false;
  return true;
}

function titleOf(markup, fallback) {
  const key = /\bt\(\s*["']([^"']+)["']\s*\)/.exec(markup)?.[1];
  const stripped = markup
    .replace(/<%[\s\S]*?%>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { titleKey: key || null, title: key ? null : stripped || fallback };
}

function discoverLinks(pages) {
  const found = new Map();
  for (const file of walk(THEME)) {
    const source = read(file);
    for (const match of source.matchAll(/<a\b([^>]*\bhref=(["'])(\/[^"']*)\2[^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = match[3].replace(/&amp;/g, "&");
      if (!validHref(href)) continue;
      const pathname = href.split(/[?#]/, 1)[0];
      if (!pages.has(pathname)) continue;
      if (pathname === "/admin" && !file.includes("/header/") && !file.includes("/users/")) continue;
      const data = titleOf(match[4], pathname.slice(1) || "Home");
      if (!found.has(href) || (!found.get(href).titleKey && data.titleKey)) {
        found.set(href, {
          id: "page-" + href,
          href,
          kind: pathname === "/profile" ? "account" : "navigation",
          ...data
        });
      }
    }
  }
  const account = read(path.join(THEME, "account/content.ejs"));
  for (const match of account.matchAll(/href="(\/profile(?:\?tab=[^"]+)?)"[\s\S]{0,350}?data-account-tab="([^"]+)"/g)) {
    const href = match[1];
    if (!validHref(href) || found.has(href)) continue;
    found.set(href, { id: "account-" + match[2], href, kind: "account", titleKey: "pages." + match[2], title: null });
  }
  return [...found.values()];
}

function discoverAdmin() {
  const script = read(ADMIN_SCRIPT);
  const modules = pairs(objectBody(script, "viewModules")).map(([id]) => id);
  const grants = new Map(pairs(objectBody(script, "viewGrant")));
  const labels = new Map();
  for (const match of objectBody(script, "groups").matchAll(
    /\[\s*["']([\w-]+)["']\s*,\s*App\.t\(\s*["']([^"']+)["']\s*\)\s*\]/g
  )) {
    labels.set(match[1], match[2]);
  }
  return { modules, grants, labels };
}

function catalog() {
  if (snapshot && Date.now() < nextRefresh) return snapshot;
  const pages = allowedPages();
  const links = discoverLinks(pages);
  const admin = discoverAdmin();
  snapshot = { links, admin };
  nextRefresh = Date.now() + REFRESH_MS;
  return snapshot;
}

function label(t, key, fallback) {
  if (!key) return fallback;
  const value = t(key);
  return value && value !== key ? value : fallback;
}

function readable(id) {
  return id.replace(/[-_]/g, " ").replace(/\b\w/g, ch => ch.toUpperCase());
}

function coreItems(user, t) {
  const { links, admin } = catalog();
  const isAdmin = permissions.any(user);
  const found = new Map();
  for (const item of links) {
    if (item.href.startsWith("/admin") && !isAdmin) continue;
    if (item.href.startsWith("/profile") && !user) continue;
    if (item.href === "/settings") continue;
    const title = label(
      t,
      item.titleKey,
      item.title || readable(item.href.split(/[?#]/)[0].slice(1)) || label(t, "nav.home", "Home")
    );
    found.set(item.href, {
      id: item.id,
      title,
      description: "",
      href: item.href,
      kind: item.kind,
      group: label(t, "search.group_" + item.kind, item.kind),
      icon: "ki-magnifier",
      keywords: ""
    });
  }
  if (!found.has("/") && catalog().links.some(item => item.href === "/")) {
    found.set("/", {
      id: "page-/",
      title: label(t, "nav.home", "Home"),
      description: "",
      href: "/",
      kind: "navigation",
      group: label(t, "search.group_navigation", "Navigation"),
      icon: "ki-home",
      keywords: ""
    });
  }
  if (isAdmin) {
    const hasGrant = grant => (grant === "*" ? user.role === "admin" : permissions.can(user, grant));
    const menu = adminNavigation.available(hasGrant, user.role);
    const addView = (id, href, titleKey) => {
      found.set(href, {
        id: "admin-" + id,
        title: label(t, titleKey, readable(id)),
        description: "",
        href,
        kind: "admin",
        group: label(t, "search.group_admin", "Admin"),
        icon: "ki-setting-2",
        keywords: ""
      });
    };

    for (const item of menu) addView(item.id, adminNavigation.url(item), item.label);
    for (const id of admin.modules) {
      if (registeredAdminViews.has(id)) continue;
      const allowed =
        id === "core"
          ? menu.some(item => item.core)
          : id === "overview" || hasGrant(admin.grants.get(id) || "system.read");
      if (!allowed) continue;
      addView(id, "/admin?tab=" + encodeURIComponent(id), admin.labels.get(id) || "admin." + id);
    }
  }
  return [...found.values()];
}

async function customPages(user, t) {
  const project = await require("./siteLayout").publicProject();
  return (project.pages || [])
    .filter(item => item.enabled && /^[a-zA-Z0-9-]{1,100}$/.test(item.slug || ""))
    .filter(
      item => !item.visibility || item.visibility === "public" || (item.visibility === "authenticated" && Boolean(user))
    )
    .map(item => ({
      id: "custom-page-" + item.slug,
      title: String(item.title || item.slug),
      description: String(item.description || ""),
      href: "/p/" + item.slug,
      kind: "navigation",
      group: label(t, "search.group_navigation", "Navigation"),
      icon: "ki-document",
      keywords: ""
    }));
}

function invalidate() {
  snapshot = null;
  nextRefresh = 0;
}

module.exports = { coreItems, customPages, invalidate, validHref, catalog, objectBody };
