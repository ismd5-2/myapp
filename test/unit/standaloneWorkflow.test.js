"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const root = path.resolve(__dirname, "../..");

test("standalone release-to-Compose workflow (mock-backed, no host modifications)", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_workflow.py"],
    { cwd: root, encoding: "utf8", timeout: 90000 }
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 18 tests/);
  assert.match(result.stderr, /OK/);
});
