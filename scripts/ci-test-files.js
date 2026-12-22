"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function isAndroidTest(file) {
  return /(?:^|[-/])(?:android|notifyvn|twa|bubblewrap)(?:[-.]|$)/i.test(file);
}

const root = path.join(__dirname, "..");

function listTestFiles(suite, ci) {
  if (!["unit", "integration", "browser", "e2e"].includes(suite)) throw new Error("Unknown test suite: " + suite);
  const dir = path.join("test", suite);
  const files = fs
    .readdirSync(path.join(root, dir))
    .filter(file => file.endsWith(".test.js") && (!ci || !isAndroidTest(file)))
    .sort()
    .map(file => path.join(dir, file));
  if (!files.length) throw new Error("No tests selected in " + dir);
  return files;
}

if (require.main === module) {
  const [suite, ...options] = process.argv.slice(2);
  const ci = process.env.CI === "true";
  const workerLimit = process.env.ISMD5_TEST_CONCURRENCY;
  if (workerLimit && !/^[1-9][0-9]?$/.test(workerLimit)) throw new Error("Invalid test worker limit");
  if (workerLimit && !options.some(option => /^--test-concurrency(?:=|$)/.test(option)))
    options.push("--test-concurrency=" + workerLimit);
  const files = listTestFiles(suite, ci);
  const result = spawnSync(process.execPath, [...options, "--test", ...files], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
module.exports = { isAndroidTest, listTestFiles };
