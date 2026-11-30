#!/usr/bin/env node
"use strict";
// Source inventory, not a substitute for browser/API acceptance. Vendor assets are excluded.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const roots = ["public/js", "admin-assets/js", "views/themes/default", "examples/addons", "android/native"];
const skip = new Set(["custom", "node_modules", ".gradle", "build", "dist", "generated", "default"]);
const patterns = {
  table: /(?:node|el|createElement|make)\(["']table["']|<table\b/gi,
  infinite: /(?:App|window\.App)\.infiniteTable\s*\(/g,
  dataTable: /\.(?:dataTable|DataTable|snapshotTable|staticDataTable)\s*\(/g,
  remote: /\bApp\.ui\.remoteTable\s*\(/g,
  nativeList: /\bLazyColumn\s*\(|\bRecyclerView\b/g
};
const items = [];
function scan(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relative = path.relative(root, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (!skip.has(entry.name) || relative === "views/themes/default") scan(full);
    } else if (entry.isFile() && /\.(js|ejs|html|kt)$/.test(entry.name) && entry.name !== "widgets.bundle.js") {
      const text = fs.readFileSync(full, "utf8");
      const counts = Object.fromEntries(
        Object.entries(patterns).map(([key, regex]) => [key, [...text.matchAll(regex)].length])
      );
      if (Object.values(counts).some(Boolean)) items.push({ file: relative, ...counts });
    }
  }
}
roots.forEach(dir => scan(path.join(root, dir)));
items.sort((a, b) => a.file.localeCompare(b.file));
if (process.argv.includes("--json")) console.log(JSON.stringify(items, null, 2));
else {
  console.log("Source candidates (manual review needed):", items.length);
  console.log("file | table | infinite | DataTable | native list");
  for (const item of items)
    console.log(`${item.file} | ${item.table} | ${item.infinite} | ${item.dataTable} | ${item.nativeList}`);
}
