"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../../standalone-installer/tests");

test("Standalone Phase 5 acceptance suite uses isolated fixtures and real loopback HTTP", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", root, "-p", "test_lab_acceptance.py", "-v"],
    {
      encoding: "utf8",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      timeout: 25000
    }
  );
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stderr, /Ran 34 tests/);
  assert.match(result.stderr, /OK/);
});
