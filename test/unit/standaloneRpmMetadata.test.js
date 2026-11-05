"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("Standalone parses real gzip/zstd RPM metadata with checksum and size guards", () => {
  const result = spawnSync(
    "python3",
    [
      "-m",
      "unittest",
      "discover",
      "-s",
      path.resolve(__dirname, "../../standalone-installer/tests"),
      "-p",
      "test_rpm_metadata.py",
      "-v"
    ],
    {
      encoding: "utf8",
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
      timeout: 20000
    }
  );
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stderr, /Ran 14 tests/);
  assert.match(result.stderr, /OK/);
});
