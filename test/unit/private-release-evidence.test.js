"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
test("private GHCR evidence binds hosted producer, source, run, all gates and exact bytes", () => {
  const result = spawnSync("python3", ["-B", path.join(__dirname, "private-release-evidence.test.py")], {
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /Ran 20 tests/);
  assert.match(result.stderr, /OK/);
});
