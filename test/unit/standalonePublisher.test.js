"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");

const repoRoot = path.resolve(__dirname, "../..");

test("standalone release publisher cryptographic fixture tests, without upload or VPS changes", () => {
  const result = spawnSync(
    "python3",
    ["-m", "unittest", "discover", "-s", "standalone-installer/tests", "-p", "test_release_publisher.py"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 115000,
      env: { ...process.env, GITHUB_REPOSITORY: "example-dev/widget" }
    }
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stderr, /Ran 29 tests/);
  assert.match(result.stderr, /OK/);
});
