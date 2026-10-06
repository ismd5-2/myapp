"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
let failed = false;

function ok(message) {
  process.stdout.write(`OK: ${message}\n`);
}

function fail(message) {
  failed = true;
  process.stderr.write(`FAIL: ${message}\n`);
}

function read(file) {
  return fs.readFileSync(path.join(root, file), "utf8");
}

function trackedEntries() {
  return execFileSync("git", ["ls-files", "-s", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .map(entry => {
      const match = entry.match(/^(\d+) [0-9a-f]+ \d+\t([\s\S]+)$/);
      return match ? { mode: match[1], file: match[2] } : null;
    })
    .filter(Boolean);
}

let permissionDrift = 0;
for (const entry of trackedEntries()) {
  const expected = entry.mode === "100755" ? 0o755 : entry.mode === "100644" ? 0o644 : null;
  if (!expected) continue;
  const target = path.join(root, entry.file);
  const actual = fs.statSync(target).mode & 0o777;
  if (actual !== expected) {
    permissionDrift += 1;
    fail(`Tracked file permission drift: ${entry.file} mode=${actual.toString(8)} expected=${expected.toString(8)}`);
  }
}
if (!permissionDrift) ok("Tracked source permissions match Git index");

const pkg = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const lockRoot = lock.packages?.[""] || {};
if (lock.version !== pkg.version || lockRoot.version !== pkg.version) {
  fail(`package/package-lock version drift: package=${pkg.version} lock=${lock.version} lockRoot=${lockRoot.version}`);
} else {
  ok(`Manifest versions agree at ${pkg.version}`);
}

const packageDeps = pkg.dependencies || {};
const lockDeps = lockRoot.dependencies || {};
if (JSON.stringify(packageDeps) !== JSON.stringify(lockDeps)) {
  fail("package-lock root dependencies do not exactly match package.json dependencies");
} else {
  ok("package-lock dependency graph matches package.json");
}

const dockerfile = read("Dockerfile");
if (!/RUN\s+npm ci --omit=dev\b/.test(dockerfile)) fail("Dockerfile must install production dependencies with npm ci");
else ok("Production image uses npm ci");

for (const workflow of [
  ".github/workflows/ci.yml",
  ".github/workflows/full-ci.yml",
  ".github/workflows/credentials-browser.yml"
]) {
  if (!/\bnpm ci\b/.test(read(workflow))) fail(`${workflow} must use npm ci`);
  else ok(`${workflow} uses npm ci`);
}

if (!/^node_modules$/m.test(read(".dockerignore"))) fail(".dockerignore must exclude host node_modules");
else ok("Docker build context excludes host node_modules");

const trackedWellKnown = execFileSync("git", ["ls-files", ".well-known"], {
  cwd: root,
  encoding: "utf8"
}).trim();
if (trackedWellKnown) fail(".well-known must stay outside the application release");
else ok(".well-known remains outside Git release scope");

if (failed) process.exitCode = 1;
else ok("Release hygiene checks passed");
