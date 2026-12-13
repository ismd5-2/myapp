"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");

test("standalone image release gate and protected workflow tests (no registry or VPS access)", () => {
  const out = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_oci_release.py", "-v"],
    { cwd: root, encoding: "utf8", timeout: 60000, env: { ...process.env, GITHUB_REPOSITORY: "sample-team/widget" } }
  );
  assert.equal(out.status, 0, `${out.stdout}\n${out.stderr}`);
  assert.match(out.stderr, /Ran [1-9]\d* tests/);
  assert.match(out.stderr, /OK/);
});

test("private draft evidence retains exact archive bytes and release gates without Actions storage", () => {
  const out = spawnSync(
    "python3",
    ["-B", "-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_private_evidence.py"],
    { cwd: root, encoding: "utf8", timeout: 60000, env: { ...process.env, GITHUB_REPOSITORY: "example-dev/widget" } }
  );
  assert.equal(out.status, 0, `${out.stdout}\n${out.stderr}`);
  assert.match(out.stderr, /OK/);
});
