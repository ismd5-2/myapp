#!/usr/bin/env node
"use strict";
/**
 * UI0 static inventory. No imports from app runtime, no filesystem mutations
 * except the explicit --write option. Findings are candidates, not violations.
 *
 * Usage:
 *   node scripts/audit-ui-metronic.js
 *   node scripts/audit-ui-metronic.js --json
 *   node scripts/audit-ui-metronic.js --write
 */
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const inventoryPath = path.join(root, "docs/UI0_METRONIC_INVENTORY.json");

const excludedParts = new Set(["node_modules", ".git", "dist", "build", "coverage", ".gradle", "vendor"]);
const excludedPrefixes = [
  "public/default/",
  "public/plugins/",
  "public/js/custom/",
  "public/js/vendor/",
  "public/js/scripts.bundle.js",
  "public/js/widgets.bundle.js",
  "public/css/style.bundle.css"
];
const roots = ["public/js", "public/custom", "public/css", "views", "examples/addons", "routers/pages.ejs"];
const rules = {
  tableMarkup: /<table\b|(?:createElement|\bnode|\bel)\(\s*["']table["']/gi,
  dataTables: /\.DataTable\s*\(|\.dataTable\s*\(/g,
  infiniteTable: /\b(?:App|window\.App)\.infiniteTable\s*\(/g,
  tabCandidate: /dataset\.[A-Za-z]*[Tt]ab\b|data-[\w-]*tab\b|btn-light-primary|\bnav nav-pills\b/g,
  textarea: /<textarea\b|(?:createElement|\bnode|\bel)\(\s*["']textarea["']/gi,
  select: /<select\b|(?:createElement|\bnode|\bel)\(\s*["']select["']/gi,
  fileInput: /type\s*=\s*["']file["']|\[type=["']file["']\]|\.type\s*=\s*["']file["']/gi,
  maxLength: /\bmaxLength\s*=|\bmaxlength\s*=/gi,
  customCounterCandidate: /countCharacters\s*\(|(?:characters|character|chars)(?:Count|Counter)\b/gi,
  clipboard: /\bClipboardJS\b|navigator\.clipboard|\bdata-clipboard-/g,
  datePicker: /\bflatpickr\s*\(|\btempusDominus\b|\bTempusDominus\b/g,
  autosize: /\bautosize\s*\(|\bdata-kt-autosize\b/g,
  select2: /\.select2\s*\(|\bdata-control=["']select2["']/g,
  dropzone: /\bnew\s+Dropzone\b|\bDropzone\s*\(|\bdata-kt-dropzone\b/g,
  toastApi: /\bApp\.toast\s*\(|\btoast\s*\(|\bbootstrap\.Toast\b/g,
  swal: /\bSwal\.fire\s*\(|\bApp\.(?:alert|confirm|prompt)\s*\(/g,
  ktComponent: /\bKT(?:Menu|Drawer|Stepper|Components|BlockUI|ImageInput|PasswordMeter)\b|\bdata-kt-[\w-]+/g,
  domEvent: /\.addEventListener\s*\(/g,
  htmlMutation: /\.innerHTML\s*=|\.insertAdjacentHTML\s*\(/g,
  importantCss: /!important\b/g
};
const priority = {
  tabCandidate: "P0",
  tableMarkup: "P0",
  infiniteTable: "P0",
  dataTables: "P0",
  textarea: "P1",
  select: "P1",
  fileInput: "P1",
  maxLength: "P1",
  customCounterCandidate: "P1",
  clipboard: "P1",
  datePicker: "P1",
  autosize: "P1",
  select2: "P1",
  dropzone: "P1",
  toastApi: "P0",
  swal: "P1",
  ktComponent: "P0",
  domEvent: "P0",
  htmlMutation: "P1",
  importantCss: "P2"
};
function normalize(value) {
  return value.split(path.sep).join("/");
}
function classify(file) {
  if (file.startsWith("public/js/admin/") || file === "public/js/admin.js") return "admin";
  if (file.startsWith("examples/addons/")) return "addon";
  if (file.endsWith(".css")) return "custom-css";
  if (file.startsWith("views/") || file.endsWith(".ejs")) return "view";
  return "app-js";
}
function isFirstParty(file) {
  if (!/\.(js|ejs|html|css)$/i.test(file)) return false;
  if (excludedPrefixes.some(prefix => file.startsWith(prefix))) return false;
  if (file.split("/").some(part => excludedParts.has(part))) return false;
  if (file.startsWith("examples/addons/")) {
    // Count addon UI, not API/service/database implementation.
    if (/\.(ejs|html|css)$/.test(file)) return true;
    return (
      /\/(?:assets|views)\//.test(file) ||
      /^examples\/addons\/[^/]+\/ui\.js$/.test(file) ||
      file === "examples/addons/_shared/osint-ui.js"
    );
  }
  return true;
}
function walk(candidate, results) {
  if (!fs.existsSync(candidate)) return;
  const relative = normalize(path.relative(root, candidate));
  const stat = fs.statSync(candidate);
  if (stat.isDirectory()) {
    if (excludedPrefixes.some(prefix => relative + "/" === prefix)) return;
    for (const entry of fs.readdirSync(candidate).sort()) walk(path.join(candidate, entry), results);
    return;
  }
  if (!stat.isFile() || !isFirstParty(relative)) return;
  const content = fs.readFileSync(candidate, "utf8");
  const lines = content.split(/\r?\n/);
  const features = {};
  for (const [name, pattern] of Object.entries(rules)) {
    if (relative.endsWith(".css") !== (name === "importantCss")) {
      if (relative.endsWith(".css")) continue;
      if (name === "importantCss") continue;
    }
    let count = 0;
    const evidence = [];
    for (let index = 0; index < lines.length; index++) {
      const matches = [...lines[index].matchAll(pattern)];
      if (!matches.length) continue;
      count += matches.length;
      evidence.push(index + 1);
    }
    if (count) features[name] = { count, lines: evidence, priority: priority[name] };
  }
  results.push({ path: relative, area: classify(relative), bytes: stat.size, lineCount: lines.length, features });
}
function run() {
  const files = [];
  for (const item of roots) walk(path.join(root, item), files);
  files.sort((a, b) => a.path.localeCompare(b.path, "en"));
  const areas = {};
  const totals = {};
  for (const file of files) {
    areas[file.area] = (areas[file.area] || 0) + 1;
    for (const [feature, value] of Object.entries(file.features)) {
      const stat = (totals[feature] ||= { occurrences: 0, files: 0 });
      stat.occurrences += value.count;
      stat.files++;
    }
  }
  const assets = [
    "public/plugins/global/plugins.bundle.js",
    "public/plugins/global/plugins.bundle.css",
    "public/plugins/custom/datatables/datatables.bundle.js",
    "public/plugins/custom/datatables/datatables.bundle.css",
    "public/plugins/custom/fullcalendar/fullcalendar.bundle.js",
    "public/plugins/custom/ckeditor",
    "public/plugins/custom/tinymce",
    "public/plugins/custom/jkanban",
    "public/plugins/custom/vis-timeline"
  ].map(file => ({ path: file, packaged: fs.existsSync(path.join(root, file)) }));
  return {
    schemaVersion: 1,
    disclaimer:
      "Static regex inventory only; each hit is a review candidate, never an automatically verified defect. Vendor/bundle/native Android UI excluded.",
    roots,
    excludedPrefixes,
    scannedFiles: files.length,
    areas,
    totals,
    assets,
    files
  };
}
if (require.main === module) {
  const result = run();
  if (process.argv.includes("--write")) {
    fs.writeFileSync(inventoryPath, JSON.stringify(result, null, 2) + "\n");
    console.log("Wrote " + path.relative(root, inventoryPath));
  } else if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    console.log("UI0 first-party UI files: " + result.scannedFiles);
    console.log("Areas: " + JSON.stringify(result.areas));
    for (const [key, value] of Object.entries(result.totals))
      console.log(key.padEnd(24) + String(value.files).padStart(4) + " files | " + value.occurrences + " matches");
    console.log("See docs/UI0_METRONIC_INVENTORY.json for per-file line candidates.");
  }
}
module.exports = { run, isFirstParty };
