"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../..");

test("Standalone Phase 13 independent signed lab evidence matrix (no VPS access)", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_certification_matrix.py"],
    { cwd: root, encoding: "utf8", timeout: 120000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } }
  );
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stderr, /Ran 29 tests/);
  assert.match(result.stderr, /OK/);
});
