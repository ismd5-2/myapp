"use strict";
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const registry = require("../ops/ci-consolidated-suites.json").ui;
function selectedTests(env, mode = "replica") {
  const suites = registry.filter(s => env[s.id.toUpperCase()] === "true");
  const all = suites.flatMap(s => {
    if (mode === "lab") return s.labTests || [];
    if (mode === "standalone" ? s.id !== "ui5_media" : s.id === "ui5_media") return [];
    return s.tests.filter(file => env.UI_LAB_PASSED !== "true" || !(s.labTests || []).includes(file));
  });
  return [...new Set(all)];
}
if (require.main === module) {
  const mode = process.argv[2] || "replica";
  if (!["lab", "standalone", "replica"].includes(mode)) throw Error("Unknown UI fixture");
  const files = selectedTests(process.env, mode);
  if (mode === "lab" && !files.length && registry.some(s => process.env[s.id.toUpperCase()] === "true")) {
    console.log("No isolated browser tests selected for affected UI suites");
    process.exit(0);
  }
  if (
    !files.length ||
    files.some(
      file =>
        !/^test\/(browser|unit|integration)\/[a-zA-Z0-9_.-]+\.test\.js$/.test(file) ||
        !fs.existsSync(path.join(__dirname, "..", file))
    )
  )
    throw Error("Missing or invalid selected replica UI test");
  console.log("Selected distinct UI tests: " + files.length + "\n" + files.join("\n"));
  const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...files], {
    stdio: "inherit",
    cwd: path.join(__dirname, "..")
  });
  process.exitCode = result.status ?? 1;
}
module.exports = { selectedTests };
