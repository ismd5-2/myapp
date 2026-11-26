#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const coverage = require("../services/tasks/coverage");

const CENTRAL = new Set([
  "services/systemTasks.js",
  "services/tasks.js",
  "services/tasks/reconcile.js",
  "services/index.js",
  "services/asyncLease.js",
  "services/operationLock.js",
  "services/permissionEngine.js",
  "services/realtime.js",
  "services/realtimeCluster.js",
  "routers/admin.js",
  "server.js",
  "migrations/20261125_001_unified_task_center.js"
]);
const PATTERN =
  /systemTasks\.(?:start|run)|jobQueue\.(?:register|enqueue)|setInterval\s*\(|setTimeout\s*\(|setImmediate\s*\(|\b(?:spawn|execFile|fork)\s*\(/;
const ENTRY_PATH = /^(services|routers|scripts)\//;

function lines(output) {
  return output.trim().split("\n").filter(Boolean);
}
function changedFiles({ cwd = process.cwd(), base = process.env.TASK_COVERAGE_BASE || "" } = {}) {
  const args = base ? ["diff", "--name-only", base + "...HEAD"] : ["diff", "--name-only", "HEAD"];
  const committed = lines(execFileSync("git", args, { cwd, encoding: "utf8" }));
  const unstaged = lines(execFileSync("git", ["diff", "--name-only"], { cwd, encoding: "utf8" }));
  const staged = lines(execFileSync("git", ["diff", "--cached", "--name-only"], { cwd, encoding: "utf8" }));
  const untracked = lines(
    execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd, encoding: "utf8" })
  );
  return [...new Set([...committed, ...unstaged, ...staged, ...untracked])];
}
function changedEntryGaps(
  files,
  { resolvedPaths = [], centralFiles = CENTRAL, cwd = process.cwd(), exists, readFile } = {}
) {
  const resolved = new Set(resolvedPaths);
  const isFile = exists || (file => fs.existsSync(path.join(cwd, file)));
  const source = readFile || (file => fs.readFileSync(path.join(cwd, file), "utf8"));
  const gaps = [];
  for (const file of files) {
    if (centralFiles.has(file) || resolved.has(file)) continue;
    if (!ENTRY_PATH.test(file) || !isFile(file)) continue;
    if (PATTERN.test(source(file))) gaps.push(file);
  }
  return gaps;
}
function checkChanged({
  cwd = process.cwd(),
  base = process.env.TASK_COVERAGE_BASE || "",
  manifest = coverage.load()
} = {}) {
  const resolved = (manifest.activities || []).flatMap(item => item.resolvedSourcePaths || []);
  return changedEntryGaps(changedFiles({ cwd, base }), { resolvedPaths: resolved, cwd });
}
function report({ includeChanged = false, cwd = process.cwd(), base = process.env.TASK_COVERAGE_BASE || "" } = {}) {
  const manifest = coverage.load();
  const validation = coverage.validate(manifest);
  return {
    valid: validation.valid,
    baseline: manifest.baseline,
    total: validation.count,
    required: 110,
    dispositionCounts: validation.dispositionCounts,
    sourcePathAudit: validation.pathAudit,
    auditCompleteness: manifest.auditCompleteness,
    runtimeVerified: manifest.runtimeVerified,
    errors: validation.errors,
    staticChangedEntryGaps: includeChanged ? checkChanged({ cwd, base, manifest }) : null,
    limitations: manifest.limitations
  };
}
function main() {
  const output = report({ includeChanged: process.argv.includes("--changed") });
  process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  if (!output.valid || (Array.isArray(output.staticChangedEntryGaps) && output.staticChangedEntryGaps.length))
    process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { changedFiles, changedEntryGaps, checkChanged, report, CENTRAL, PATTERN };
