#!/usr/bin/env node
/**
 * Static, reproducible API1 route inventory: router-local paths only.
 * Dynamic loops, imported sub-routers and runtime Addon routes require manual review.
 */
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const files = fs
  .readdirSync(path.join(root, "routers"))
  .filter(name => name.endsWith(".js"))
  .sort();
const entries = [];
for (const name of files) {
  const source = fs.readFileSync(path.join(root, "routers", name), "utf8");
  const matcher = /\b([A-Za-z_$][\w$]*)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*(["'\x60])(\/[^"'\x60]*)\3/g;
  for (const match of source.matchAll(matcher)) {
    entries.push({
      file: "routers/" + name,
      line: source.slice(0, match.index).split("\n").length,
      router: match[1],
      method: match[2].toUpperCase(),
      path: match[4]
    });
  }
}
if (require.main === module) {
  const groups = {};
  for (const entry of entries) groups[entry.file] = (groups[entry.file] || 0) + 1;
  const output = {
    note: "Static router-local literal declaration inventory; not a complete resolved runtime endpoint list",
    scannedRouterFiles: files.length,
    staticDeclarations: entries.length,
    grouped: groups,
    entries
  };
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  else {
    process.stdout.write(
      "Scanned " + files.length + " router files; " + entries.length + " static literal route declarations.\n"
    );
    Object.entries(groups).forEach(([file, count]) => process.stdout.write(file + ": " + count + "\n"));
    process.stdout.write("Use --json for file/line/verb/path. Dynamic route registrations require separate review.\n");
  }
}
module.exports = { entries, files };
