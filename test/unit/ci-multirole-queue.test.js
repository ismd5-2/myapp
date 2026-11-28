"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("Admission and UI share one queue while rejecting mismatched role, run and reservation", () => {
  const result = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts/ci-multirole-queue.test.py")], {
    encoding: "utf8",
    timeout: 20000
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran 9 tests/);
  assert.match(result.stderr, /OK/);
});
