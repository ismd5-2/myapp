"use strict";
const path = require("node:path");
const { getCallSites } = require("node:util");

// Existing services can be configured before their first request. The HTTP
// transport discovers additional services without changes to this list.
const presets = [
  "default",
  "cron",
  "google",
  "lara",
  "mymemory",
  "webhook",
  "addon",
  "crawler",
  "zalo",
  "telegram",
  "facebook",
  "packages"
];
// Rule IDs share a collection with UUID-keyed groups.
const validId = value => typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const service = scope =>
  typeof scope === "string" &&
  /^[a-z][a-zA-Z0-9_-]{0,62}$/.test(scope) &&
  !validId(scope) &&
  !Object.hasOwn(Object.prototype, scope) &&
  !["prototype", "direct", "inherit"].includes(scope);
const addon = scope => typeof scope === "string" && /^addon:[a-z][a-z0-9-]{0,62}$/.test(scope);
const addonScope = id => (id === "website-crawler" ? "crawler" : "addon:" + id);
const dynamic = scope => service(scope) && !presets.includes(scope);

const root = path.resolve(__dirname, "../..");
// Use the server module, never a URL, request path, header or user-supplied ID.
// Keep nested clients in the same feature together, including background jobs.
function caller() {
  for (const { scriptName } of getCallSites(8, { sourceMap: false })) {
    if (!path.isAbsolute(scriptName)) continue;
    const [dir, entry] = path.relative(root, scriptName).split(path.sep);
    if (!["services", "routers"].includes(dir) || !entry || entry === "egress" || entry === "cronHttp.js") continue;
    const id = entry
      .replace(/\.[cm]?js$/, "")
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase();
    if (service(id)) return id;
  }
  return "default";
}

function label(scope) {
  if (dynamic(scope))
    return scope
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, c => c.toUpperCase());
}

module.exports = { presets, validId, service, addon, addonScope, dynamic, caller, label };
