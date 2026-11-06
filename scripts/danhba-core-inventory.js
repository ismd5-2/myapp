"use strict";

/**
 * Read-only dependency inventory for the Danh Bạ Hà Tĩnh product extraction.
 * It does not delete files, modify data, or alter application behavior.
 *
 * Usage:
 *   node scripts/danhba-core-inventory.js
 *   node scripts/danhba-core-inventory.js --json
 */
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_ROOT = path.resolve(__dirname, "..");
const SCAN_PATHS = ["app.js", "server.js", "routers", "services", "models", "middleware", "views", "public/js"];
const IGNORE_DIRS = new Set([".git", "node_modules", "coverage", "dist", "build"]);
const EXTENSIONS = new Set([".js", ".cjs", ".mjs", ".ejs", ".html", ".json"]);
const REQUIRED_CORE = [
  "routers/admin.js",
  "routers/coreAdmin.js",
  "routers/adminOperations.js",
  "services/adminPermissions.js",
  "services/backup.js",
  "models/User.js",
  "middleware/auth.js",
  "middleware/csrf.js",
  "middleware/rateLimit.js"
];
const ENTRY_PATHS = new Set([
  "app.js",
  "server.js",
  "routers/index.js",
  "routers/pages.js",
  "services/index.js",
  "middleware/securityHeaders.js"
]);

const PATTERNS = {
  addons: /\b(?:addons?|UserAddon|Addon[A-Za-z0-9_]*)\b|\/addons(?:\/|\b)/gi,
  wallet: /\b(?:wallets?|Wallet[A-Za-z0-9_]*|deposits?|Deposit[A-Za-z0-9_]*)\b|\/api\/wallet\b/gi
};

function listFiles(root, relative, output) {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return;
  const stat = fs.statSync(absolute);
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.isDirectory() && IGNORE_DIRS.has(entry.name)) continue;
      if (entry.isSymbolicLink()) continue;
      listFiles(root, path.posix.join(relative, entry.name), output);
    }
  } else if (stat.isFile() && EXTENSIONS.has(path.extname(relative))) {
    output.push(relative);
  }
}

function classifyText(source) {
  const output = {};
  for (const [key, regex] of Object.entries(PATTERNS)) {
    regex.lastIndex = 0;
    const lines = source.split(/\r?\n/);
    const hits = [];
    lines.forEach((line, index) => {
      regex.lastIndex = 0;
      if (regex.test(line)) hits.push(index + 1);
    });
    output[key] = hits;
  }
  return output;
}

function audit(root = DEFAULT_ROOT) {
  const requiredCore = REQUIRED_CORE.map(file => ({ file, present: fs.existsSync(path.join(root, file)) }));
  const files = [];
  for (const scanPath of SCAN_PATHS) listFiles(root, scanPath, files);
  files.sort();
  const categories = { addons: [], wallet: [] };
  for (const file of files) {
    const analysis = classifyText(fs.readFileSync(path.join(root, file), "utf8"));
    for (const key of Object.keys(categories)) {
      if (!analysis[key].length) continue;
      categories[key].push({ file, lines: analysis[key], entryPoint: ENTRY_PATHS.has(file) });
    }
  }
  return {
    product: "Danh Bạ Hà Tĩnh",
    mode: "read-only",
    scannedFiles: files.length,
    requiredCore,
    categories,
    readyForRemoval: false,
    note: "Keyword matches are review candidates, not proof that a file may be deleted."
  };
}

function summarize(report) {
  const lines = ["Danh Bạ Hà Tĩnh — Core extraction inventory (read-only)"];
  lines.push("Scanned files: " + report.scannedFiles);
  for (const category of ["addons", "wallet"]) {
    const matches = report.categories[category];
    lines.push(category + ": " + matches.length + " matching files");
    for (const item of matches.filter(row => row.entryPoint)) {
      lines.push("  ENTRY " + item.file + " at lines " + item.lines.slice(0, 30).join(", "));
    }
  }
  const missing = report.requiredCore.filter(item => !item.present).map(item => item.file);
  lines.push(missing.length ? "MISSING PROTECTED CORE: " + missing.join(", ") : "Protected Core files: present");
  lines.push("No changes made. Removal requires a separately tested product branch.");
  return lines.join("\n");
}

if (require.main === module) {
  const result = audit();
  process.stdout.write(process.argv.includes("--json") ? JSON.stringify(result, null, 2) + "\n" : summarize(result) + "\n");
  if (result.requiredCore.some(item => !item.present)) process.exitCode = 2;
}

module.exports = { audit, classifyText, summarize, REQUIRED_CORE };
