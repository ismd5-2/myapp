"use strict";
const appView = require("./appView");
const { escapeXML } = require("ejs");
const { displayName } = require("../brand");
const mimeType = "text/html;profile=mcp-app";
const views = {
  chatgpt_status: ["measuredAt", "enabled", "state", "total", "pending", "unacknowledged", "nearLimit"],
  system_metrics: ["ref", "measuredAt", "stale", "cpuPct", "memoryUsedPct", "rssMb"],
  release_assessment: [
    "state",
    "verification",
    "expected",
    "matched",
    "complete",
    "beforePct",
    "afterPct",
    "delta",
    "threshold",
    "beforeP95",
    "afterP95",
    "beforeIncidents",
    "afterIncidents"
  ],
  task_summary: ["total", "active", "failed24h", "stale"],
  database_statistics: [
    "at",
    "stale",
    "collections",
    "documents",
    "dataBytes",
    "storageBytes",
    "indexBytes",
    "indexes"
  ],
  incident_triage: ["critical", "error", "warning", "unassignedReview", "next", "limited"],
  food_order_summary: [
    "state",
    "days",
    "from",
    "until",
    "created",
    "pending",
    "cancelled",
    "fulfilled",
    "revenueVnd",
    "missingTotals"
  ]
};
const csp = { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] };
const has = name => Object.hasOwn(views, name);
// Stable protocol identifier, independent of the site's editable display name.
const uiRoot = "ui://quangit/";
const uri = name => uiRoot + name + ".html";
const metadata = name => (has(name) ? { _meta: { ui: { resourceUri: uri(name) } } } : {});
function labels(name, lang) {
  const t = (lang === "en" ? require("../../locales/en.json") : require("../../locales/vi.json")).mcp;
  const keys = ["search", "empty", "unknown", "no", "yes", "metrics", "partial", ...views[name]];
  return {
    title: t[name] || require("../../locales/chatgpt/" + lang + ".json").mcp[name],
    ...Object.fromEntries(keys.map(k => [k, t["view_" + k] || t["metric_" + k] || k]))
  };
}
function html(name) {
  if (!has(name)) throw Error("resource");
  const site = escapeXML(
    displayName(String(globalThis.configs?.app_name || process.env.APP_NAME || "").trim() || undefined)
  );
  const messages = JSON.stringify({ vi: labels(name, "vi"), en: labels(name, "en") }).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${site}</title><style>
:root{color-scheme:light dark;font:14px/1.5 system-ui,sans-serif;--tint:color-mix(in srgb,CanvasText 7%,Canvas);--accent:light-dark(#006b63,#6fdfc7)}
*{box-sizing:border-box}body{margin:0;padding:16px;color:CanvasText;background:Canvas;overflow-wrap:anywhere}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}b,output{color:var(--accent);font-size:12px;font-weight:650}b{letter-spacing:.1em}
h1{margin:4px 0 0;font-size:19px;font-weight:680}input{border:1px solid color-mix(in srgb,CanvasText 22%,Canvas);background:Canvas;color:inherit;border-radius:9px;padding:10px;max-width:100%;font:inherit}
main{max-height:480px;overflow:auto}section{margin:10px 0;display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(145px,100%),1fr))}
article{background:var(--tint);padding:11px;border-radius:9px;display:grid;gap:5px;align-content:start;min-width:0}span{opacity:.8;font-size:12px}strong{font-weight:600;font-size:16px;font-variant-numeric:tabular-nums}progress{width:100%;accent-color:var(--accent);height:7px}output{display:block;margin-top:10px}</style></head>
<body><header><div><b>${site}</b><h1></h1></div><input type="search" maxlength="80"></header>
<output aria-live="polite"></output><main></main><script>(${appView.toString()})(${messages})</script></body></html>`;
}
function register(server, names) {
  for (const name of names.filter(has)) {
    const address = uri(name);
    const options = { mimeType, _meta: { ui: { csp } } };
    server.registerResource("view_" + name, address, options, async () => ({
      contents: [{ uri: address, ...options, text: html(name) }]
    }));
  }
}
module.exports = { has, register, metadata, html, views };
